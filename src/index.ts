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

export type TTaskFunction<R extends any = void> = (taskEnv: {
  error: (e: string) => void;
}) => R;
export type TPriorityKey = number;
export type TUniqueKey = string | number;

type TTaskExecConfig = { func: TTaskFunction; uniqExecKeys?: TUniqueKey[] };
type TTaskStack = {
  tasks: Record<TPriorityKey, Array<TTaskExecConfig>>;
  tree: Record<TPriorityKey, TTaskStack>;
};
type TTaskTreeByUniqueKeys = {
  numTree: Record<number, TTaskTreeByUniqueKeys>;
  strTree: Record<string, TTaskTreeByUniqueKeys>;
  executed: boolean;
};

export class TaskManager {
  #stack = createTaskStack();
  #initedQueue: VoidFunction | null = null;
  #canExec = true;

  timingFunction = (callback: VoidFunction) => queueMicrotask(callback);

  put(
    task: TTaskFunction,
    priorityKeys: TPriorityKey[] = [0],
    uniqExecKeys?: TUniqueKey[]
  ) {
    putToTree(
      task,
      this.#stack,
      priorityKeys.length ? priorityKeys : [0],
      uniqExecKeys?.length ? uniqExecKeys : undefined
    );

    this.#run();
  }

  reject() {
    this.#canExec = false;
  }

  #run() {
    if (!this.#initedQueue) {
      this.#canExec = true;

      this.#initedQueue = () => {
        if (this.#canExec) {
          this.#exec();
        }

        this.clear();
        this.#canExec = true;
      };

      this.timingFunction(this.#initedQueue);
    }
  }

  #exec() {
    try {
      const taskList = getOrderedTaskList(this.#stack);
      let executedUniqKeys;

      for (let task of taskList) {
        let canRun = true;

        if (task.uniqExecKeys) {
          if (!executedUniqKeys) {
            executedUniqKeys = createUniqKeysStack();
          }

          canRun = returnUniqnessAndPutKeyToStack(
            executedUniqKeys,
            task.uniqExecKeys
          );
        }

        if (canRun) {
          let errorData = null;

          try {
            task.func({ error: (e) => (errorData = e) });
          } catch (e) {
            errorData = e;
          }
        }
      }
    } catch (e) {
      console.error(e);
    }
  }

  clear() {
    this.#stack = createTaskStack();
    this.#initedQueue = null;
  }
}

function createTaskStack(): TTaskStack {
  return { tasks: {}, tree: {} };
}

function returnUniqnessAndPutKeyToStack(
  uniqueKeysRoot: TTaskTreeByUniqueKeys,
  keys: TUniqueKey[]
) {
  let current = uniqueKeysRoot;

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const branch = typeof key === 'number' ? current.numTree : current.strTree;
    let node = branch[key as any];

    if (!node) {
      node = branch[key as any] = createUniqKeysStack();
    }

    if (i === keys.length - 1) {
      if (!node.executed) {
        node.executed = true;
        return true;
      }
      return false;
    }

    current = node;
  }

  return true;
}

function createUniqKeysStack(): TTaskTreeByUniqueKeys {
  return {
    numTree: Object.create(null),
    strTree: Object.create(null),
    executed: false,
  };
}

function putToTree(
  task: TTaskFunction,
  stack: TTaskStack,
  priorityKeys: TPriorityKey[],
  uniqExecKeys?: TUniqueKey[]
) {
  if (priorityKeys.length === 1) {
    if (!stack.tasks[priorityKeys[0]]) {
      stack.tasks[priorityKeys[0]] = [];
    }

    stack.tasks[priorityKeys[0]].push({ func: task, uniqExecKeys });
  } else {
    if (!stack.tree[priorityKeys[0]]) {
      stack.tree[priorityKeys[0]] = createTaskStack();
    }

    putToTree(
      task,
      stack.tree[priorityKeys[0]],
      priorityKeys.slice(1),
      uniqExecKeys
    );
  }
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

export const queue = new TaskManager();
