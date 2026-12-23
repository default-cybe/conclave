/** What the checks on recorded traffic share: how exchanges group into routes, and the shape of a lead. */
import { templateSegment } from '../../browser/endpoints';
import { hasMark, json } from './redact';
import { headerOf, labelled, type Exchange } from './store';

/** Something worth one request. Never a finding: nothing here knows who may see what. */
export interface Lead {
  kind: 'access-gap' | 'object-flow' | 'identity-diff' | 'signal';
  /** 0 to 100, for the order only. */
  score: number;
  route: string;
  why: string;
  /** Ids of the exchanges it rests on. */
  exchanges: string[];
  /** The one call that would test it. */
  test: string;
}

export const pathOf = (x: Exchange): string => x.url.replace(/^[a-z]+:\/\/[^/?#]*/i, '').replace(/[?#].*$/, '') || '/';
export const originOf = (x: Exchange): string => /^[a-z]+:\/\/[^/?#]*/i.exec(x.url)?.[0].toLowerCase() ?? '';

export const templatePath = (path: string) => path.split('/').map((s) => (hasMark(s) ? '{secret}' : templateSegment(s))).join('/');

/** "GET https://app.test/api/orders/{id}", with the operation of a GraphQL request. */
export function routeOf(x: Exchange): string {
  const body = x.requestBody && /graphql/i.test(x.url) ? (json(x.requestBody) as { operationName?: unknown } | undefined) : undefined;
  return `${x.method} ${originOf(x)}${templatePath(pathOf(x))}${typeof body?.operationName === 'string' ? ` ${body.operationName.slice(0, 60)}` : ''}`;
}

export const typeOf = (x: Exchange) => (headerOf(x.responseHeaders, 'content-type') ?? '').toLowerCase();
export const isWrite = (x: Exchange) => !['GET', 'HEAD', 'OPTIONS'].includes(x.method);
export const isAsset = (x: Exchange) => /^(?:image|font|audio|video)\/|css|javascript|wasm/.test(typeOf(x)) || /\.(?:css|js|mjs|map|png|jpe?g|gif|svg|ico|woff2?|ttf|webp)$/i.test(pathOf(x));

/** A replay of a stored exchange, as the HttpSend call that does it. */
export function replay(x: Exchange, change: Record<string, unknown>): string {
  return `HttpSend ${JSON.stringify({ exchange: x.id, ...change })}`;
}
/** The role to replay an exchange as so that it stays itself. */
export const sameRole = (x: Exchange) => (labelled(x.who) ? { role: x.who } : {});
