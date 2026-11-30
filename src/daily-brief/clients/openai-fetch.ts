import type { ClientOptions } from 'openai';

/** 鉴权请求停留在已校验的模型地址，即使该地址返回重定向。 */
export const fetchOpenAi: NonNullable<ClientOptions['fetch']> = (input, init) =>
  fetch(input, { ...init, redirect: 'error' });
