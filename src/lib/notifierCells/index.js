function addStack(value) {
  stack = { prev: stack, value };

  if (stack.prev) {
    stack.prev.next = stack;
  }
}

function popStack() {
  stack = stack?.prev;

  if (stack) {
    stack.next = undefined;
  }
}

let stack;

function _decorateLikeArray(
  management,
  getRawArray,
  { getListCellId, getListCellKey }
) {
  const rawArray = getRawArray();
  const cellMapById = {};
  const cellMapByKey = {};
  const sortedIds = [];

  for (let i = 0; i < rawArray.length; i++) {
    const item = rawArray[i];

    const id = getListCellId(item, i, rawArray);
    const key = getListCellKey(item, i, rawArray);

    sortedIds.push(id);
  }

  const getOrderedById = (getter) => {
    return sortedIds.map((id) => getter(id));
  };

  management.map = (mapHandler) => {
    const ordered = getOrderedById((id) => cellMapById[id].getHush());

    return ordered.map(mapHandler);
  };
  management.cellMap = (mapHandler) => {
    const ordered = getOrderedById((id) => cellMapById[id]);

    return ordered.map(mapHandler);
  };

  management.getOrderedCells = (sortFn) => {};
}

const NO_WATCH = Symbol('NO_WATCH');

function decorateLikeArray(
  management,
  getRawArray,
  { getListCellId, getListCellKey },
  subs
) {
  const rawArray = getRawArray();
  let mapById = {};
  let idMapByIndex = {};
  const cellMapById = {};
  const sortedIds = new Map();

  for (let i = 0; i < rawArray.length; i++) {
    const item = rawArray[i];

    const id = getListCellId(item, i, rawArray);

    mapById[id] = item;
    idMapByIndex[i] = id;

    sortedIds.set(id, i);
  }

  // Если усложнять функцию, то в ключах внутри getItemCellById нвдо дёргать будет management.getOrderById вместо прямого доступа к sortedIds
  management.getOrderById = (id) => sortedIds.get(id);

  management.getItemCellByIndex = (index) =>
    management.getItemCellById(idMapByIndex[index], { watchOrder: true });

  management.getItemCells = () => {
    const result = [];

    for (let i = 0; i < rawArray.length; i++) {
      result.push(management.getItemCellByIndex(i));
    }

    return result;
  };

  management.size = () => rawArray.length;

  management.getItemCellById = (
    id,
    { keyDescriptors = [], watchOrder = false } = { keyDescriptors: [] }
  ) => {
    const cachedComputed = cellMapById[id];

    if (cachedComputed) {
      return cachedComputed;
    } else {
      return (cellMapById[id] = computedCell(
        () => {
          if (id in mapById) {
            management.get();
          }

          return mapById[id];
        },
        {
          //force: watchOrder,
          keyDescriptors: [
            [
              management,
              () => [id in mapById, watchOrder ? sortedIds.get(id) : NO_WATCH],
            ],
            ...keyDescriptors,
          ],
        }
      ));
    }
  };

  // Можно сделать механизм передачи функции как возвращаемое из mapHandler для проброса вычисления зависимостей на уровень реактивности элемента
  management.map = (mapHandler) => {
    return computedCell(() => management.get().map(mapHandler), {
      getListCellId,
      getListCellKey,
    });
  };

  management.filter = (filterHandler) => {
    return computedCell(() => management.get().filter(filterHandler), {
      getListCellId,
      getListCellKey,
    });
  };

  management.reduce = (reduceHandler, initialValue) => {
    // Что с геттерами id и key, надо будет подумать как быть здесь с этим и нужны ли они
    return computedCell(
      () => management.get().reduce(reduceHandler, initialValue),
      { getListCellId, getListCellKey }
    );
  };

  management.sort = (sortHandler) => {
    const array = getRawArray();
    let isChanged = false;

    array.sort(sortHandler);

    for (let i = 0; i < array.length; i++) {
      const itemId = getListCellId(array[i], i, array);

      if (i !== sortedIds.get(itemId)) {
        sortedIds.set(itemId, i);
        idMapByIndex[i] = itemId;

        isChanged = true;
      }
    }

    if (isChanged) {
      triggerSubscribers(subs, management, array);
    }
  };

  return {
    preNotify: () => {
      // Может переделаю на поиск отсутствующих и явно буду оповещать, не знаю
      const array = getRawArray();

      mapById = {};
      idMapByIndex = {};
      sortedIds.clear();

      for (let i = 0; i < array.length; i++) {
        const item = array[i];

        const id = getListCellId(item, i, array);

        mapById[id] = item;
        idMapByIndex[i] = id;

        sortedIds.set(id, i);
      }
    },
  };
}

export function reactiveCell(value, options) {
  let current = value;
  const subs = new Set();
  const management = {};
  let likeArray = false;
  let preNotifyArray;

  management.get = () => {
    if (stack) {
      subs.add(stack.value);
    }

    return current;
  };

  management.set = (v) => {
    if (v instanceof Function) {
      v = v(current);
    }

    if (!options?.force && current === v) {
      return;
    }

    current = v;

    if (preNotifyArray) {
      preNotifyArray();
    }

    triggerSubscribers(subs, management, v);

    return v;
  };

  if (options?.getListCellId && options?.getListCellKey) {
    const arrayDecorateManagement = decorateLikeArray(
      management,
      () => current,
      options,
      subs
    );
    likeArray = true;
    preNotifyArray = arrayDecorateManagement.preNotify;
  }

  management.hushGet = () => current;

  management.isArray = () => likeArray;

  management.isReactive = true;

  return management;
}

// Пока что нифига не deep
function isDeepEquals(a_1, a_2) {
  if (a_1.length !== a_2.length) {
    return false;
  }

  for (let i in a_1) {
    if (a_1[i] !== a_2[i]) {
      return false;
    }
  }

  return true;
}

const awaiting = Symbol('awaiting');

export function computedCell(
  compute,
  { keyDescriptors = [], getListCellId, getListCellKey, force } = {}
) {
  let current;
  const subs = new Set();
  const keyCache = new WeakMap();
  const management = {};
  let currentPut = null;
  let cancelPut = null;
  let inited = false;
  let likeArray = false;
  let preNotifyArray;

  management.get = () => {
    if (stack) {
      subs.add(stack.value);
    }

    if (currentPut) {
      return current;
    }

    if (!inited) {
      rewriteComputedKeyCache(keyDescriptors, keyCache);

      addStack(management);
      current = compute();
      popStack();

      inited = true;

      if (current?.isAwaiting) {
        const put = (currentPut = createPut());

        cancelPut = current.callback(put);
      }
    }

    return current?.isAwaiting ? awaiting : current;
  };

  management.notify = (changes) => {
    let isChanged = false;

    if (changes) {
      const prevKeys = keyCache.get(changes);
      const keyDescriptor = keyDescriptors.find(([o]) => o === changes);

      if (keyDescriptor) {
        // Тут можно было бы вызвать и геттер, ведь по правилам нотифаеры отработает с пустым стеком, в конце планировщика
        const currentKeys = keyDescriptor[1](changes.hushGet());
        // А тут не совсем Deep
        const isEquals = isDeepEquals(currentKeys, prevKeys);

        if (isEquals) {
          return;
        }

        isChanged = true;
      }
    }

    rewriteComputedKeyCache(keyDescriptors, keyCache);

    currentPut = null;
    if (cancelPut) {
      cancelPut();
      cancelPut = null;
    }

    addStack(management);
    const value = compute();
    popStack();

    if (value?.isAwaiting) {
      const put = (currentPut = createPut());

      cancelPut = value.callback(put);
    }

    if (isChanged || force || value !== current) {
      current = value;

      if (preNotifyArray) {
        preNotifyArray();
      }

      triggerSubscribers(subs, management, current);
    }
  };

  if (getListCellId && getListCellKey) {
    addStack(management);
    current = compute();
    popStack();

    const arrayDecorateManagement = decorateLikeArray(
      management,
      () => current,
      {
        getListCellId,
        getListCellKey,
      },
      subs
    );

    likeArray = true;
    preNotifyArray = arrayDecorateManagement.preNotify;
  }

  function createPut() {
    const put = (value) => {
      if (put === currentPut) {
        const prev = current;

        current = value;

        if (current !== prev) {
          triggerSubscribers(subs, management, current);
        }
      }
    };

    return put;
  }

  management.hushGet = () => current;

  management.isArray = () => likeArray;

  management.isReactive = true;

  return management;
}

function triggerSubscribers(subs, sourceManagement, value) {
  const _subs = [...subs.values()];

  subs.clear();

  for (let management of _subs) {
    management.notify(value instanceof Object ? sourceManagement : undefined);
  }
}

function rewriteComputedKeyCache(keyDescriptors, keyCache) {
  for (let descriptor of keyDescriptors) {
    keyCache.set(descriptor[0], descriptor[1](descriptor[0].hushGet()));
  }
}

export function actionCell(action) {
  const management = {};

  management.notify = () => {
    addStack(management);
    action();
    popStack();
  };

  management.isReactive = true;

  return management.notify;
}

export function eventCell(eventResolver, events) {
  const management = {};
  const subs = new Map();
  const listeners = new Map();

  for (let e of events) {
    subs.set(e, new Set());
  }

  for (let e of events) {
    listeners.set(e, new Set());
  }

  const getEventDescriptFromResolverAndTriggerSubscribers = () => {
    addStack(management);
    const eventDescriptor = eventResolver();
    popStack();

    return eventDescriptor;
  };

  management.notify = () => {
    const eventDescriptor = getEventDescriptFromResolverAndTriggerSubscribers();

    // Заглушки для eventData - может убрать или как-то прокинуть
    const [eventName, { eventData = [] } = {}] = eventDescriptor;

    const _subs = [...subs.get(eventName).values()];

    subs.get(eventName).clear();

    for (let sub of _subs) {
      sub.notify(eventName, ...eventData);
    }

    for (let sub of listeners.get(eventName).values()) {
      sub(eventName, ...eventData);
    }
  };

  management.listen = (event) => {
    if (stack) {
      if (event) {
        subs.get(event).add(stack.value);
      } else {
        for (let e of events) {
          subs.get(e).add(stack.value);
        }
      }
    }
  };

  management.addHandler = (listener, event) => {
    if (event) {
      listeners.get(event).add(listener);
    } else {
      for (let e of events) {
        listeners.get(e).add(listener);
      }
    }
  };

  management.isReactive = true;

  getEventDescriptFromResolverAndTriggerSubscribers();

  return management;
}

export function asyncStacking() {
  const stackManagement = stack?.value;

  if (!stackManagement) {
    throw new Error(
      'Невалидный вызов хранителей контекста реактивности вне какого-либо контекста'
    );
  }

  return (callback) => {
    addStack(stackManagement);
    const cancelAction = callback();
    popStack();

    return cancelAction;
  };
}

export function asyncStackedAction(callback) {
  const stackManagement = stack?.value;

  if (!stackManagement) {
    throw new Error(
      'Невалидный вызов хранителей контекста реактивности вне какого-либо контекста'
    );
  }

  let cancelAction;

  return (...args) => {
    addStack(stackManagement);
    const result = callback(...args);
    popStack();

    if (result?.cancelAction) {
      cancelAction?.();
      cancelAction = result.cancelAction;

      return result.result ?? null;
    }

    return result;
  };
}

export function pipe(callback) {
  return { isAwaiting: true, callback };
}

export function isReactiveCell(cell) {
  return cell.isReactive;
}

export function isReactiveArrayCell(cell) {
  return cell.isArray?.();
}
// let count = 0;

// const r = reactiveCell(2);
// const o = reactiveCell({ field_1: 0, field_2: 100 });
// const c = computedCell(
//     () =>
//         pipe((put) => {
//             setInterval(() => put(r.get() * (o.get().field_2 + ++count)), 1000);
//         }),
//     {keyDescriptors: [[o, (o) => [o.field_2]]]}
// );
// const a = actionCell(() => {
//     const as = asyncStacking();
//     const logValue = c.get();

//     return setTimeout(() => as(() => console.log(logValue)), 1000);
// });

// console.log('Computed now is:');
// a();

// setTimeout(() => {
//     console.log('Trigger computed and action by reactive. Computed now is:');
//     o.set({ field_1: 0, field_2: 10 });
// }, 2000);

const arr = reactiveCell([{ f: 1 }, { f: 2 }, { f: 3 }], {
  getListCellId: (i) => i.f,
  getListCellKey: true,
});
const c = arr.getItemCellById(1, { watchOrder: true });

actionCell(() => console.log(c.get()))();

setTimeout(() => arr.set((a) => [...a].reverse()), 1000);
