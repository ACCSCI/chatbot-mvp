// Tool: add_todo
// Records a todo item into an in-memory list (cleared on process restart).
// Validates that the text is non-empty.

import { defineTool } from '@flue/runtime';
import * as v from 'valibot';

// In-memory store. Scope: process lifetime. Boundary: cleared on restart.
// This is a documented limitation of the MVP; persistence to disk/DB is
// a deliberate follow-up.
const todos: { id: number; text: string; createdAt: string }[] = [];
let nextId = 1;

export const addTodo = defineTool({
  name: 'add_todo',
  description:
    '记录一条待办事项到内存列表。当员工说"提醒我"、"记一下"、"待办"、"todo" 时调用。text 是必填的待办内容。',
  input: v.object({
    text: v.pipe(
      v.string(),
      v.minLength(1, '待办内容不能为空'),
      v.maxLength(200, '待办内容过长（上限 200 字符）'),
    ),
  }),
  output: v.object({
    ok: v.boolean(),
    id: v.number(),
    text: v.string(),
    total: v.number(),
    list: v.array(
      v.object({
        id: v.number(),
        text: v.string(),
        createdAt: v.string(),
      }),
    ),
  }),
  async run({ input }) {
    const item = {
      id: nextId++,
      text: input.text,
      createdAt: new Date().toISOString(),
    };
    todos.push(item);
    return {
      ok: true,
      id: item.id,
      text: item.text,
      total: todos.length,
      list: [...todos],
    };
  },
});
