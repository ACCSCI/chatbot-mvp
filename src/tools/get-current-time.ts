// Tool: get_current_time
// Returns the current local time and ISO timestamp.
// No parameters required.

import { defineTool } from '@flue/runtime';
import * as v from 'valibot';

export const getCurrentTime = defineTool({
  name: 'get_current_time',
  description:
    '返回当前服务器时间（含时区）。当员工问"几点"、"现在几点"、"当前时间"、"今天日期"等问题时调用。',
  input: v.object({}),
  output: v.object({
    iso: v.string(),
    local: v.string(),
    timezone: v.string(),
  }),
  async run() {
    const now = new Date();
    return {
      iso: now.toISOString(),
      local: now.toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
  },
});
