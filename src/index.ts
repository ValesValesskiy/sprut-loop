// Сделать тайминг-функцию при пуше тасок в зависимости от контекста, типа пушим мы из потока основного или из своей же очереди
// то есть стоит сделать отдельную функцию при желании делать прыжок из очереди микротасок во времени на следующую итерацию, кадр отрисовки

// Сделать разделение на слои по индексу, пушить в них, но в свой нельзя, откладывать при партициях и следить за откладыванием слоёв
// Возвращать при добавлении тасок что-то похожее на промис для ошибок и завершений(жизненный цикл)
// отменять всё либо отменять слои
// подумать над методом запуска извне а не изнутри автоматически и тоже возвращать состояние - оператор выполнения, пульт управления
// держать стек вызовов когда пушим из тасок

// Либо пушить в свои и ок, во времени всё равно прерывания будут, может пределы настроить, может сервисные вызывать функии для определения продолжения
// В СИ окружении может просто прерывания будут, это потом подумаю
// Можно сделать функцию основного потока после завершения цикла, в СИ это точно полезно будет наверное
// Если нельзя в свой, то при пуше в свой индекс пушить в будущий слой наперёд, который будет после окончания всего лупа, когда индексы слоёв сбросятся в ноль
// Можно сделать разрешение отдельной опцией.

// Также написать стейтменеджер можно на простых отложенных функциях, а внутри это будет запускаться один раз, снимать флаг запуска и применять значение
// Пушить можно просто в разные массивы задач, а в микротаске запускать их в нужном порядке как по приоритетам - по слоям

// По новой
// Роль слоёв - ожидать выполнение предыдущих, даже если они разошлись в асинхрон, и выполнять только после того как всё зарезолвится в предыдущих слоях
// Внутри слоёв всё выполняется подряд одним скопом и отлавливаются результаты и ошибки, при появлении ошибок выполняется выброс ошибок в слушатели либо наверх, если таковых нету
// Можно сделать настройку, выбрасывать ли ошибки наверх, в контекст выполнения основной программы, или сделать слушаетль самого таск менеджера
// Добавить возможность отменять слой
// Отмена слоя не отменяет следующие слои
// Слой - это индекс, если добавление происходит меньшим или равным нынешнему в выполнении тасок, добавлять слой впереди.
// ВременнОй оптимизацией будет заниматься менеджер(sprut-async-partition-cycles), добавлять слои даже меньшего инекса можно прямо в очередь, можно с разрывом по таймауту

// Сделать чтобы uniqueNode в TTaskExecConfig хранила список нод, если задан режим выполнения, при котором при отмене происходит отмена отдельной таски, а переопределённая предыдущяя версия должна стать актуальной

export type TTaskFunction<R extends any = void> = (taskEnv: {
  error: (e: string) => void;
}) => R;
export type TPriorityKey = number;
export type TUniqueKey = string | number;

type TTaskExecConfig = {
  func: TTaskFunction;
  uniqExecKeys?: TUniqueKey[];
  priorityKeys: TPriorityKey[];
  uniqueNode?: TTaskTreeByUniqueKeys;
};
type TTaskStack = {
  tasks: Record<TPriorityKey, Array<TTaskExecConfig>>;
  tree: Record<TPriorityKey, TTaskStack>;
};
type TTaskTreeByUniqueKeys = {
  numTree: Record<number, TTaskTreeByUniqueKeys>;
  strTree: Record<string, TTaskTreeByUniqueKeys>;
  task?: TTaskExecConfig;
};

export class TaskManager {
  #stack = createTaskStack();
  #uniqueKeysTree = createUniqKeysStack();
  #initedQueue: VoidFunction | null = null;
  #execState = { cancelled: false };

  timingFunction = (callback: VoidFunction) => queueMicrotask(callback);

  put(
    task: TTaskFunction,
    priorityKeys: TPriorityKey[] = [0],
    uniqExecKeys?: TUniqueKey[],
    isOverride = true
  ) {
    const normalizedPriors = priorityKeys.length ? priorityKeys : [0];
    const normalizedUniq = uniqExecKeys?.length ? uniqExecKeys : undefined;

    const taskConfig: TTaskExecConfig = {
      func: task,
      priorityKeys: normalizedPriors,
      uniqExecKeys: normalizedUniq,
    };

    if (normalizedUniq) {
      const canAdd = resolveUniqueConflict(
        this.#uniqueKeysTree,
        normalizedUniq,
        taskConfig,
        isOverride
      );

      if (!canAdd) return;
    }

    putToTree(taskConfig, this.#stack);

    this.#run();
  }

  reject() {
    this.#execState.cancelled = true;
  }

  #run() {
    if (!this.#initedQueue) {
      const currentBatchState = { cancelled: false };
      this.#execState = currentBatchState;

      this.#initedQueue = () => {
        const currentStack = this.#stack;
        this.clear();

        if (!currentBatchState.cancelled) {
          this.#exec(currentStack, currentBatchState);
        }
      };

      this.timingFunction(this.#initedQueue);
    }
  }

  #exec(stack: TTaskStack, batchState: { cancelled: boolean }) {
    try {
      const taskList = getOrderedTaskList(stack);

      for (const task of taskList) {
        if (batchState.cancelled) break;
        if (task.uniqueNode && task.uniqueNode.task !== task) continue;

        let errorData = null;

        try {
          task.func({ error: (e) => (errorData = e) });
        } catch (e) {
          errorData = e;
        }
      }
    } catch (e) {
      console.error(e);
    }
  }

  clear() {
    this.#stack = createTaskStack();
    this.#uniqueKeysTree = createUniqKeysStack();
    this.#initedQueue = null;
  }
}

function getOrCreateUniqueNode(
  uniqKeys: TUniqueKey[],
  uniqueTree: TTaskTreeByUniqueKeys
): TTaskTreeByUniqueKeys {
  let node = uniqueTree;

  for (let i = 0; i < uniqKeys.length; i++) {
    const key = uniqKeys[i];
    if (typeof key === 'number') {
      let next = node.numTree[key];
      if (!next) {
        next = node.numTree[key] = createUniqKeysStack();
      }
      node = next;
    } else {
      let next = node.strTree[key];
      if (!next) {
        next = node.strTree[key] = createUniqKeysStack();
      }
      node = next;
    }
  }

  return node;
}

function createTaskStack(): TTaskStack {
  return { tasks: {}, tree: {} };
}

function getPriorityTreeNodeByKey(key: number, node: TTaskStack) {
  return node.tree[key];
}

function getPriorityTasksByKeyPath(
  priorityKeys: number[],
  priorityTree: TTaskStack
): TTaskExecConfig[] | null {
  let node = priorityTree;

  for (let key = 0; key < priorityKeys.length - 1; key++) {
    node = getPriorityTreeNodeByKey(priorityKeys[key], node);

    if (!node) {
      return null;
    }
  }

  const prior = priorityKeys[priorityKeys.length - 1];

  return node.tasks[prior];
}

function getUniqueTreeNodeByKey(
  key: string | number,
  node: TTaskTreeByUniqueKeys
) {
  return typeof key === 'number' ? node.numTree[key] : node.strTree[key];
}

function getUniqueTreeNodeByKeyPath(
  uniqKeys: Array<string | number>,
  uniqueTree: TTaskTreeByUniqueKeys
): TTaskTreeByUniqueKeys | null {
  let node = uniqueTree;

  for (let key of uniqKeys) {
    node = getUniqueTreeNodeByKey(key, node);

    if (!node) {
      return null;
    }
  }

  return node;
}

function createUniqueTreeNodeByKeyPath(
  uniqKeys: Array<string | number>,
  uniqueTree: TTaskTreeByUniqueKeys,
  taskConfig: TTaskExecConfig
): TTaskTreeByUniqueKeys | null {
  let node = uniqueTree;

  for (let key of uniqKeys) {
    const currrent = getUniqueTreeNodeByKey(key, node);

    if (!currrent) {
      if (typeof key === 'number') {
        node.numTree[key] = node = createUniqKeysStack();
      } else {
        node.strTree[key] = node = createUniqKeysStack();
      }
    } else {
      node = currrent;
    }
  }

  node.task = taskConfig;

  return node;
}

function createUniqKeysStack(
  taskConfig?: TTaskExecConfig
): TTaskTreeByUniqueKeys {
  return {
    numTree: Object.create(null),
    strTree: Object.create(null),
    task: taskConfig,
  };
}

function resolveUniqueConflict(
  uniqueTree: TTaskTreeByUniqueKeys,
  uniqExecKeys: TUniqueKey[],
  newTaskConfig: TTaskExecConfig,
  isOverride: boolean
): boolean {
  const uniqueNode = getOrCreateUniqueNode(uniqExecKeys, uniqueTree);

  if (uniqueNode.task && !isOverride) {
    return false;
  }

  uniqueNode.task = newTaskConfig;
  newTaskConfig.uniqueNode = uniqueNode;

  return true;
}

function putToTree(taskConfig: TTaskExecConfig, stack: TTaskStack) {
  const { priorityKeys } = taskConfig;
  let current = stack;

  for (let i = 0; i < priorityKeys.length - 1; i++) {
    const key = priorityKeys[i];

    if (!current.tree[key]) {
      current.tree[key] = createTaskStack();
    }

    current = current.tree[key];
  }

  const lastKey = priorityKeys[priorityKeys.length - 1];

  if (!current.tasks[lastKey]) {
    current.tasks[lastKey] = [];
  }

  current.tasks[lastKey].push(taskConfig);
}

function getOrderedTaskList(stack: TTaskStack) {
  const queue: TTaskExecConfig[] = [];

  const priors: TPriorityKey[] = Object.getOwnPropertyNames(stack.tasks)
    .map(Number)
    .sort((a, b) => a - b);
  const childPriors: TPriorityKey[] = Object.getOwnPropertyNames(stack.tree)
    .map(Number)
    .sort((a, b) => a - b);

  let i = 0;
  let j = 0;

  while (true) {
    if (!(i in priors) && !(j in childPriors)) {
      break;
    }

    if (i in priors && j in childPriors) {
      if (priors[i] <= childPriors[j]) {
        for (let task of stack.tasks[priors[i]]) {
          queue.push(task);
        }

        i++;
      } else {
        const childQueue = getOrderedTaskList(stack.tree[childPriors[j]]);

        queue.push(...childQueue);

        j++;
      }
    } else {
      if (i in priors) {
        for (let task of stack.tasks[priors[i]]) {
          queue.push(task);
        }

        i++;
      }

      if (j in childPriors) {
        const childQueue = getOrderedTaskList(stack.tree[childPriors[j]]);

        queue.push(...childQueue);

        j++;
      }
    }
  }

  return queue;
}

let getTaskResolveHandelrs: <
  T extends any[],
  R extends ReturnType<TTaskFunction<T>>,
>(
  task: Task<T, R>
) => Array<(...args: R) => void>;
let getTaskRejectHandlers: <
  T extends any[],
  R extends ReturnType<TTaskFunction<T>>,
>(
  task: Task<T, R>
) => Array<(error: string) => void>;

class Task<
  SuccessArgs extends any[],
  TaskArgs extends ReturnType<TTaskFunction<SuccessArgs>> = ReturnType<
    TTaskFunction<SuccessArgs>
  >,
> {
  #onSuccess: Array<(...args: TaskArgs) => void> = [];
  #onFailed: Array<(error: string) => void> = [];
  #task: TTaskFunction<SuccessArgs>;

  constructor(task: TTaskFunction<SuccessArgs>) {
    this.#task = task;
    this.#onSuccess.push();
  }

  static {
    getTaskResolveHandelrs = (task) => task.#onSuccess;
    getTaskRejectHandlers = (task) => task.#onFailed;
  }
}
