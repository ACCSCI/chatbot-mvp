// Tool: calculator
// Safely evaluates a math expression. Only digits, whitespace, and +-*/(). are allowed.
// Rejects anything that could be a function call, variable, or string literal.

import { defineTool } from '@flue/runtime';
import * as v from 'valibot';

const SAFE_EXPR = /^[\d+\-*/().\s]+$/;

export const calculator = defineTool({
  name: 'calculator',
  description:
    '安全地计算一个数学表达式。支持 +、-、*、/、括号和数字。员工说"算一下"、"X+Y"、"X*Y" 时调用。',
  input: v.object({
    expr: v.pipe(
      v.string(),
      v.minLength(1, '表达式不能为空'),
      v.maxLength(200, '表达式过长'),
    ),
  }),
  output: v.object({
    ok: v.boolean(),
    expr: v.string(),
    value: v.nullable(v.number()),
    error: v.nullable(v.string()),
  }),
  async run({ input }) {
    const expr = input.expr.trim();
    if (!SAFE_EXPR.test(expr)) {
      return {
        ok: false,
        expr,
        value: null,
        error: '表达式包含非法字符（仅允许数字、+ - * / 括号和空白）',
      };
    }
    try {
      // eslint-disable-next-line no-new-func
      const value = Function(`"use strict"; return (${expr});`)();
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return {
          ok: false,
          expr,
          value: null,
          error: '计算结果不是有限数',
        };
      }
      return { ok: true, expr, value, error: null };
    } catch (e) {
      return {
        ok: false,
        expr,
        value: null,
        error: `计算失败: ${(e as Error).message}`,
      };
    }
  },
});
