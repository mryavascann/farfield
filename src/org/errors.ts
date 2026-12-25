/**
 * Turn what the network or the contract said into a name and one plain sentence.
 * Pure: works on error objects already thrown by the core clients.
 */
import { NetworkError } from '@stellar/stellar-sdk';
import { contractErrorName, SimulationFailed } from '../core/disburser';
import { NetworkTooExpensive } from '../core/rent';
import { TxFailedError, TxUnknownError } from '../core/submit';
import { copy } from './strings';

export interface Explained {
  /** Contract error name (`WrongTranche`), host condition (`SignatureAlreadyUsed`) or a generic kind. */
  name: string;
  text: string;
  /** Transaction hash when the failure is on the ledger. */
  hash?: string;
}

export const CONTRACT_ERROR_TEXT: Readonly<Record<string, string>> = {
  ClaimAlreadyBound: 'This programme number is already bound to an account. Unbind it first if that was a mistake.',
  ClaimNotFound: 'The contract has no claim with this programme number.',
  ClaimUnbound: 'This claim was unbound. Approve a new registration for it before paying.',
  WrongTranche: 'This tranche number does not follow the last one paid. Refresh and try again.',
  UnknownOfficer: 'The officer key is not registered on the contract.',
  OfficerInactive: 'The officer is deactivated on the contract.',
  OfficerDailyCapExceeded: "The officer has reached today's limit of account openings.",
  FirstTrancheCapExceeded: 'The amount is above the first-payment limit set in the contract.',
  InvalidAmount: 'The amount must be greater than zero.',
  EmptyBatch: 'Nothing was selected.',
  InvalidToken: 'The contract does not hold that asset.',
};

/** Host conditions, matched on the host's own message text. */
const HOST_CONDITIONS: ReadonlyArray<{ needle: string; name: string; text: string }> = [
  { needle: 'nonce already exists', name: 'SignatureAlreadyUsed', text: "The recipient's signature was already used in an earlier transaction. Ask for a new registration." },
  { needle: 'signature has expired', name: 'SignatureExpired', text: "The recipient's signature has expired. Ask for a new registration." },
  { needle: 'failed ed25519 verification', name: 'BadSignature', text: 'A signature does not match: the recipient or officer signature was changed or made for another address.' },
  { needle: 'unauthorized function call', name: 'Unauthorized', text: 'A required signature is missing or belongs to someone else.' },
  { needle: 'resource limit', name: 'ResourceLimitExceeded', text: 'The transaction is larger than the network allows. Send fewer at once.' },
  { needle: 'balance is not sufficient', name: 'InsufficientBalance', text: 'The contract does not hold enough funds for this payment.' },
  { needle: 'insufficient balance', name: 'InsufficientBalance', text: 'The contract does not hold enough funds for this payment.' },
];

function hostCondition(detail: string): { name: string; text: string } | undefined {
  const d = detail.toLowerCase();
  return HOST_CONDITIONS.find((c) => d.includes(c.needle));
}

/** The host found no contract at the address. One node can be behind, so this alone sends nobody to a new organisation. */
const gone = (detail: string): Explained | undefined =>
  (detail.includes('Error(Storage, MissingValue)') ? { name: 'OrganisationGone', text: copy.contractNotFound } : undefined);

function firstLine(s: string): string {
  return s.split('\n').find((l) => l.trim())?.trim().slice(0, 200) ?? s.slice(0, 200);
}

/** The live network, not the request, stopped the step: what it asked for would work on another day. */
export const isNetworkTrouble = ({ name }: Explained): boolean =>
  ['OrganisationGone', 'NoTestUsdc', 'NetworkTooExpensive', 'NetworkError', 'TransactionFailed', 'SimulationFailed', 'Unknown'].includes(name);

export function explainError(e: unknown): Explained {
  if (e instanceof NetworkTooExpensive) return { name: e.name, text: e.message };
  if (e instanceof TxUnknownError) return { name: 'Unknown', text: copy.checkingEarlier, hash: e.hash };
  if (e instanceof SimulationFailed) {
    const name = e.contractError ?? contractErrorName(e.detail);
    if (name) return { name, text: CONTRACT_ERROR_TEXT[name] ?? 'The contract refused the call.' };
    const host = gone(e.detail) ?? hostCondition(e.detail);
    if (host) return host;
    return { name: 'SimulationFailed', text: `The network refused the call before sending it: ${firstLine(e.detail)}` };
  }
  if (e instanceof TxFailedError) {
    const host = e.detail ? hostCondition(e.detail) : undefined;
    return { name: host?.name ?? 'TransactionFailed', text: host?.text ?? 'The transaction did not succeed and moved no money.', hash: e.hash };
  }
  // The RPC client throws the server's own JSON-RPC error, a plain object, as it is.
  const answer = typeof e === 'object' && e !== null && !(e instanceof Error) ? e as { code?: unknown; message?: unknown } : undefined;
  const message = e instanceof Error ? e.message : String(answer?.message ?? e);
  const name = contractErrorName(message);
  if (name) return { name, text: CONTRACT_ERROR_TEXT[name] ?? 'The contract refused the call.' };
  const host = gone(message) ?? hostCondition(message);
  if (host) return host;
  if (/^no XLM path on the DEX|^DEX purchase failed.*"op_(too_few_offers|over_source_max)"/.test(message)) return { name: 'NoTestUsdc', text: copy.noTestUsdc };
  if (/^DEX purchase failed.*"op_underfunded"/.test(message)) return { name: 'NetworkTooExpensive', text: copy.usdcTooDear };
  if (/"tx_too_late"/.test(message)) return { name: 'NetworkError', text: copy.tooLate };
  if (/^account not found/i.test(message)) {
    return { name: 'NetworkError', text: 'The Stellar test network did not return the paying account. Check the connection and try again. If the network was reset, choose Start over in the menu.' };
  }
  if (e instanceof TypeError || e instanceof NetworkError || typeof answer?.code === 'number' ||
      /failed to fetch|networkerror|load failed|timed? ?out|(^horizon|status code) (429|5\d\d)|^friendbot failed|^DEX purchase failed|^classic (transaction|payment submission) failed/i.test(message)) {
    return { name: 'NetworkError', text: 'Could not reach the Stellar test network. Check the connection and try again.' };
  }
  return { name: 'Error', text: firstLine(message) };
}
