import { only, type SurfaceSpec } from '@conclave/core/surface/spec';
import { changesFor, clamp, type Change } from './bindings';

type Message = { type: 'initialize'; id: number | string } | { type: 'ready' } | { type: 'size'; height: number } | { type: 'edit'; changes: Change[]; id?: string | number };

/** No actions, tools, links, approval or agent messages cross this boundary. */
export function bridgeMessage(data: unknown, fields: SurfaceSpec['fields']): Message | null {
  if (!only(data, 'jsonrpc id method params') || data.jsonrpc !== '2.0') return null;
  const { id, method, params } = data;
  if (id !== undefined && !Number.isSafeInteger(id) && !(typeof id === 'string' && id.length <= 80)) return null;
  switch (method) {
    case 'ui/initialize': return id === undefined ? null : { type: 'initialize', id };
    case 'ui/notifications/initialized': return { type: 'ready' };
    case 'ui/notifications/size-changed':
      return only(params, 'height width') && Number.isFinite(params.height) ? { type: 'size', height: clamp(Math.round(params.height), 80, 640) } : null;
    case 'ui/update-model-context': {
      const changes = changesFor(fields, params);
      return changes ? { type: 'edit', changes, id } : null;
    }
    default: return null;
  }
}
