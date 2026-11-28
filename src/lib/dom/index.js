// Сделать батчинг(таск-менеджер), дерево зависимостей условных вычисляемых рендеров и списков, списки
import {
    actionCell,
    eventCell,
    isReactiveArrayCell,
    isReactiveCell,
} from '../notifierCells/index.js';
import { queue } from '../taskManager/index.js';

queue.put(() => console.log('Hello from queue 3'), [0, 1, 3]);
queue.put(() => console.log('Hello from queue 1'), [0, 1]);
queue.put(() => console.log('Hello from queue 4'), [0, 2]);
queue.put(() => console.log('Hello from queue 2'), [0, 1, 2]);

function nodeFilter(el) {
    return !(el === false || el === null || el === undefined);
}

function explainToFlat(children) {
    const result = [];

    for (let ch of children) {
        if (ch?.nodeType === 'fragment') {
            result.push(...ch.children);
        } else if (ch instanceof Array && !isReactiveCell(ch)) {
            result.push(...explainToFlat(ch));
        } else {
            result.push(ch);
        }
    }

    return result;
}

export function r(tag, attributes = {}, children = []) {
    const el = document.createElement(tag);

    for (let a in attributes) {
        if (a === 'events') {
            for (let e in attributes.events) {
                el.addEventListener(e, attributes.events[e]);
            }
        } else {
            if (isReactiveCell(attributes[a])) {
                const domConnector = actionCell(() =>
                    el.setAttribute(a, attributes[a].get())
                );

                domConnector();
            } else {
                el.setAttribute(a, attributes[a]);
            }
        }
    }

    if (children) {
        el.append(
            ...explainToFlat(
                children.filter(nodeFilter).map((ch) => {
                    return handleRender(ch);
                })
            )
        );
    }

    return el;
}

function handleRender(ch) {
    if (typeof ch === 'string') {
        return document.createTextNode(ch);
    } else if (ch.listRender) {
        const { itemRender, arrayCell } = ch;
        const reactiveItems = arrayCell.get();
        let init = true;
        actionCell(() => {
            if (init) {
                arrayCell.get();
                return;
            }
            console.log(m, arrayCell.get().map(itemRender));
            const n = arrayCell.get().map(itemRender);
            for (let i = 1; i < m.length; i++) {
                m[i].remove();
            }
            m[0].after(...n);
            m[0].remove();

            m = n;
        })();
        init = false;
        const render = reactiveItems.map(itemRender);

        let m = render;

        return m;
    } else if (isReactiveCell(ch)) {
        const node = document.createTextNode('');

        const domConnector = actionCell(() => {
            node.textContent = ch.get();
        });

        domConnector();

        return node;
    } else if (ch instanceof Array) {
        return explainToFlat(ch);
    } else if (ch.conditionRender) {
        const { render, lifeCycleEmitter, isInitRender } = ch;

        const comment = document.createComment('');
        let node = isInitRender ? handleRender(render()) : null;

        lifeCycleEmitter.addHandler(() => {
            console.log('condition start');
            node = handleRender(render());

            if (node.nodeType === 'fragment') {
                for (let i = node.children.length - 1; i >= 0; i--) {
                    comment.after(...handleRender(node.children[i]));
                }

                comment.remove();
            } else {
                comment.replaceWith(node);
            }
            console.log('condition end');
        }, 'mount');

        lifeCycleEmitter.addHandler(() => {
            if (node.nodeType === 'fragment') {
                for (let i = node.children.length - 1; i > 0; i--) {
                    node.children[i].remove();
                }

                node.children[0].replaceWith(comment);
            } else {
                node.replaceWith(comment);
            }

            node = null;
        }, 'unmount');

        return isInitRender
            ? node?.nodeType === 'fragment'
                ? handleRender(node.children.map(handleRender))
                : node
            : comment;
    } else {
        return ch;
    }
}

export function fragment(children) {
    return { nodeType: 'fragment', children };
}

export function mount(dom, target, isPrepend) {
    if (dom.nodeType === 'fragment') {
        isPrepend
            ? target.prepend(...dom.children)
            : target.append(...dom.children);
    } else {
        isPrepend ? target.prepend(dom) : target.append(dom);
    }
}

export function conditionRender(conditionCell, render) {
    const lifeCycleEmitter = eventCell(() => {
        const isRender = conditionCell.get();

        return [isRender ? 'mount' : 'unmount'];
    }, ['mount', 'unmount']);

    return {
        conditionRender: true,
        render,
        lifeCycleEmitter,
        isInitRender: conditionCell.get(),
    };
}

export function listRender(arrayCell, itemRender) {
    return {
        arrayCell,
        listRender: true,
        itemRender,
    };
}
