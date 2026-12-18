/**
 * Read why a Soroban transaction failed from its diagnostic events.
 *
 * The transaction result only says `invokeHostFunctionTrapped`; the reason is in the
 * diagnostic `error` events: topics `["error", Error(<type>, <code>)]` and a data value
 * that holds the host's message (a string, or a vector whose first item is the string).
 * Pure: works on already-fetched XDR, in Node and in the browser.
 */
import { Address, scValToNative, xdr } from '@stellar/stellar-sdk/base';
import { CONTRACT_ERRORS } from './disburser';

/** `Error(Contract, #4)`, `Error(Auth, ExistingValue)`, ... (the host's own notation). */
export function scErrorText(e: xdr.ScError): string {
  if (e.type === 'sceContract') return `Error(Contract, #${e.contractCode})`;
  const type = e.type.replace(/^sce/, '');
  const code = e.code.name.replace(/^scec/, '');
  return `Error(${type}, ${code})`;
}

function scValText(v: xdr.ScVal): string {
  switch (v.type) {
    case 'scvString':
      return v.str.toString();
    case 'scvSymbol':
      return v.sym.toString();
    case 'scvError':
      return scErrorText(v.error);
    case 'scvAddress':
      return Address.fromScAddress(v.address).toString();
    case 'scvVec':
      return `[${(v.vec ?? []).map(scValText).join(', ')}]`;
    default:
      try {
        const n = scValToNative(v);
        return typeof n === 'string' ? n : JSON.stringify(n, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));
      } catch {
        return v.type;
      }
  }
}

export interface HostFailure {
  /** Every `Error(...)` seen in error events, outermost last. */
  errors: string[];
  /** Host messages of those events ("nonce already exists for address", ...). */
  messages: string[];
  /** Contract error name from `CONTRACT_ERRORS`, when a contract error was raised. */
  contractError?: string;
}

export function readHostFailure(events: readonly xdr.DiagnosticEvent[]): HostFailure {
  const errors: string[] = [];
  const messages: string[] = [];
  let contractCode: number | undefined;
  for (const d of events) {
    const body = d.event.body;
    if (body.type !== 'v0') continue;
    const [first, second] = body.v0.topics;
    if (!first || first.type !== 'scvSymbol' || first.sym.toString() !== 'error') continue;
    if (second?.type === 'scvError') {
      const text = scErrorText(second.error);
      if (!errors.includes(text)) errors.push(text);
      if (second.error.type === 'sceContract' && contractCode === undefined) contractCode = second.error.contractCode;
    }
    const data = body.v0.data;
    const msg = data.type === 'scvVec' && data.vec?.[0] ? scValText(data.vec[0]) : scValText(data);
    if (msg && !messages.includes(msg)) messages.push(msg);
  }
  const out: HostFailure = { errors, messages };
  if (contractCode !== undefined) out.contractError = CONTRACT_ERRORS[contractCode] ?? `ContractError#${contractCode}`;
  return out;
}

/** True when any error or message contains `needle` (case-insensitive). */
export function failureMentions(f: HostFailure, needle: string): boolean {
  const n = needle.toLowerCase();
  return [...f.errors, ...f.messages].some((s) => s.toLowerCase().includes(n));
}
