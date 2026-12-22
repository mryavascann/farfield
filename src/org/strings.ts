import { PRODUCT_NAME } from '../core/brand';
import type { SetupStepId } from '../core/org-setup';

/** Every text the organisation panel shows, in one table. `{name}` marks a value. */
export const strings = {
  en: {
    pageTitle: `${PRODUCT_NAME} · Organisation panel`,
    heading: 'Organisation panel',
    testnet: 'TESTNET',
    keysNote: 'Testnet demo keys, stored in this browser.',
    configError: 'This panel has no valid TESTNET settings. Open it from the field kiosk or the demo site.',
    storageError: 'This browser cannot save the panel. Allow site storage and reload.',

    setupTitle: 'Start a demo organisation',
    setupIntro:
      'This creates fresh test keys in this browser, funds them from the testnet faucet, buys test USDC, deploys your own copy of the contract and registers a field officer. No real money is involved.',
    setupStart: 'Start a demo organisation',
    setupRunning: 'Setting up… about {seconds} s left.',
    setupDone: 'Organisation ready.',
    setupFailed: 'Stopped at “{step}”: {message}',
    setupRetry: 'Try again',
    setupInterrupted: 'the page was closed during this step.',
    setupRetryNote: 'Continues from the step that stopped; finished steps are not repeated.',
    stepPending: 'waiting',
    stepRunning: 'in progress',
    stepDone: 'done',
    stepFailed: 'stopped',
    stepSkipped: 'already done',
    stepSeconds: 'about {seconds} s',
    steps: {
      'fund-admin': 'Fund the manager account',
      'fund-sender': 'Fund the fee-paying sender account',
      'buy-usdc': 'Buy test USDC',
      deploy: 'Deploy the contract',
      'fund-xlm': 'Fund the contract with XLM',
      'fund-usdc': 'Fund the contract with USDC',
      'register-officer': 'Register the field officer',
    } satisfies Record<SetupStepId, string>,
    uploadWasm: 'Upload the contract code',
    setupTransaction: 'Setup transaction',
    txLink: 'transaction',
    contract: 'Contract',
    contractLink: 'View contract',
    reset: 'Reset demo organisation',
    resetWarning: 'This deletes the demo keys and registrations from this browser. The contract stays on testnet.',
    resetConfirm: 'Delete the demo organisation',
    cancel: 'Cancel',

    guide: {
      setup: { title: 'Start a demo organisation', description: 'Create a demo organisation on Stellar testnet.' },
      register: { title: 'Register the recipient', description: 'Open the recipient page and send a registration to this panel.' },
      attest: { title: 'Attest as the field officer', description: 'Check the recipient’s code and the programme number, then attest the registration.' },
      pay: { title: 'Pay as the programme manager', description: 'Select the attested registration and send its first USDC payment.' },
    },
    guideCompare: {
      title: 'Compare with today’s path',
      description: 'Send a plain payment and see it fail on the ledger. Then open and pay the same address in one transaction.',
    },
    guideWhileRunning: 'While this runs, create the recipient.',
    guideWaiting: 'Registration {code} is here. You can attest it when the setup finishes.',
    guideTitle: 'Demo guide',
    guideStatus: { done: 'Done', current: 'Current', upcoming: 'Upcoming' },
    guideCompared: 'The plain payment failed on the ledger. One transaction then opened the same address and paid it. Next: pay the next tranche, or restore the recipient from its backup card.',
    guidePaid: 'You opened an account that did not exist, in one transaction. Next: compare with today’s path. It needs a registration that has not been paid.',
    guideAnother: { hosted: 'On the recipient page, choose Register another person (demo).', kiosk: 'Register another phone.' },
    guideHide: 'Hide guide',
    guideShow: 'Show guide',
    goSetup: 'Go to setup',
    goOfficer: 'Go to field officer',
    goManager: 'Go to programme manager',
    goCompare: 'Go to the comparison',
    openRecipient: 'Open the recipient page in a new tab',

    viewsLabel: 'Views',
    officerTab: 'Field officer',
    managerTab: 'Programme manager',
    sharedNote:
      'Demo: officer and manager share this browser. In the field they are different people and devices, and the contract requires both signatures.',

    // officer
    officerTitle: 'Field officer',
    phoneTitle: 'Register a phone',
    phoneIntro: 'Connect the phone to the same Wi-Fi as this computer and scan. The page is served by this computer, not by the internet.',
    phoneQr: 'QR code for {url}',
    phoneOther: 'Other addresses',
    phoneNoAddress: 'No local network address is available. Connect this computer to Wi-Fi to register a phone.',
    phoneSameDevice: 'No phone? Open the recipient page in a new tab',
    phoneHosted: 'Open the recipient page in another tab of this browser',
    inboxKiosk: 'Watching this kiosk for registrations from phones on the local network.',
    inboxKioskError: 'Could not read the kiosk inbox. Retrying.',
    inboxHosted: 'Registrations arrive by pasting a token, scanning a QR code, or from a recipient tab in this browser.',
    pasteLabel: 'Paste a token',
    pasteAdd: 'Add registration',
    scan: 'Scan QR',
    scanStop: 'Stop camera',
    scanStarting: 'Starting the camera…',
    scanHint: 'Hold the recipient’s registration QR code in front of the camera.',
    cameraDenied: 'Camera permission was refused. Paste the token instead.',
    cameraMissing: 'No camera is available. Paste the token instead.',
    cameraFailed: 'Could not use the camera. Paste the token instead.',
    added: 'Registration added: code {code}.',
    addedFromTab: 'Registration received from a recipient tab: code {code}.',
    tokenInvalid: 'This is not a valid {product} registration token ({code}).',
    tokenWrongContract: 'This token is for a different USDC contract.',
    tokenExpired: 'This registration expired at ledger {ledger}. Ask the recipient to register again.',
    tokenDuplicate: 'This registration is already here (code {code}).',
    newTitle: 'New registrations',
    noNew: 'No new registrations.',
    askCode: 'Ask the recipient: is your code {code}?',
    address: 'Address {address}',
    validUntil: 'Valid until ledger {ledger} (about {date})',
    validUntilLedger: 'Valid until ledger {ledger}',
    inspectorTitle: 'What the recipient signed',
    signedTrust: 'Signed: accept USDC (trust).',
    signedAmount: 'Amount: none.',
    signedSender: 'Sender: none.',
    signedOrg: 'Organisation contract: none.',
    rawToken: 'Raw token',
    refLabel: 'Programme number',
    refHint: 'An example is filled in. Replace it with your own, such as HH-0042.',
    refHintField: 'Enter the number from your programme list, such as HH-0042.',
    claimHash: 'Claim hash {hash}',
    hashNote: 'Only this hash goes on chain.',
    refEmpty: 'Enter the programme number.',
    refControl: 'Remove control characters from the programme number.',
    refClaimError: 'Could not calculate the claim ID. Check the programme number and organisation settings.',
    refTooLong: 'Use at most 64 characters.',
    refInUse: 'This programme number is already given to another registration.',
    attest: 'Attest',
    attestedTitle: 'Attested',
    attestedLine: 'Code {code} · {ref} · attested, waiting for the programme manager',
    noAttested: 'Nothing attested yet.',
    source: { kiosk: 'from the kiosk', paste: 'pasted', scan: 'scanned', tab: 'from a recipient tab' },

    // manager
    managerTitle: 'Programme manager',
    countersTitle: 'Contract',
    accountsOpened: 'Accounts opened',
    totalPaid: 'Total paid (USDC)',
    contractXlm: 'Contract XLM',
    contractUsdc: 'Contract USDC',
    capacity: 'Openings left',
    refresh: 'Refresh',
    refreshing: 'Reading the contract…',
    countersError: 'Could not read the contract. {message}',
    updated: 'Updated {time}',
    defaultAmount: 'Default amount for new payments (USDC)',
    capNote: 'First payment limit set in the contract: {cap} USDC.',
    readyTitle: 'Ready to pay',
    noReady: 'No attested registrations yet.',
    selectAll: 'Select all',
    columns: ['Code', 'Programme number', 'Address', 'Amount (USDC)'],
    lastOpening: 'Opening: ',
    lastTranche: 'Tranche {tranche}: ',
    select: 'Select code {code}',
    amountFor: 'Amount (USDC) for code {code}',
    batchNote: 'Up to {max} new accounts fit in one transaction. Larger selections are split.',
    sendSelected: 'Send selected',
    sending: 'Sending… keep this page open.',
    selectionEmpty: 'Select at least one registration.',
    selectionUsdc: 'The selection needs {total} USDC; the contract holds {have} USDC.',
    selectionXlm: 'The contract has XLM for {count} more accounts.',
    amountFormat: 'Enter an amount like 4.5, with a dot and up to 7 decimals.',
    amountZero: 'Enter an amount greater than zero.',
    amountCap: 'Above the first payment limit of {cap} USDC.',
    amountUsdc: 'The contract holds only {have} USDC.',
    batchProgress: 'Transaction {index} of {count}: {accounts}',
    batchSent: 'Transaction {index} of {count}: {accounts} opened',
    accountCount: { one: '{count} account', other: '{count} accounts' },
    setupTransactions: 'Setup transactions ({count})',
    batchFailed: 'Transaction {index} of {count} failed: {name}. {text}',
    effectAccount: 'Account created',
    effectTrustline: 'USDC trustline created',
    effectCredit: '{amount} USDC credited',
    effectSummary: 'This account did not exist one transaction earlier.',
    viewTransaction: 'View transaction',
    effectsChecking: 'Checking the effects on Horizon…',
    effectsMissing: 'Horizon does not show all three effects yet: {problems}',
    resultsTitle: 'Results',
    paidTitle: 'Paid',
    noPaid: 'Nothing paid yet.',
    exportPayments: 'Export payments (CSV)',
    exportNote: 'One row per tranche, with its time read from the ledger. The file links programme numbers to addresses: keep it private.',
    exportReading: 'Reading each payment from the ledger…',
    exportDone: { one: '{count} payment exported.', other: '{count} payments exported.' },
    exportFailed: 'Could not read every payment from the ledger, so no file was made. Try again.',
    paidRow: 'Code {code} · {ref} · {address}',
    trancheCount: { one: '{count} tranche', other: '{count} tranches' },
    paidTotals: '{tranches} paid · {total} USDC in total',
    paidTotalsLocal: '{tranches} paid in this browser',
    nextTranche: 'Pay next tranche',
    nextAmount: 'Next tranche amount (USDC) for code {code}',
    noRecipientSignature: 'No signature needed from the recipient.',
    trancheSent: 'Tranche {tranche} sent: {amount} USDC credited.',
    unbind: 'Unbind',
    unbindWarning:
      'Unbinding frees this programme number so a new registration can be paid for it (for example, if the wrong phone was registered). Payment history stays on the contract; no money moves.',
    unbindConfirm: 'Unbind the claim',
    unbound: 'Unbound. The programme number can be attested for a new registration.',
    unboundTitle: 'Unbound',
    errorLine: '{name}: {text}',

    // comparison
    compareTitle: 'Compare with today’s path',
    compareIntro: 'Pick an attested registration that has not been paid. Both payments go to the same address that has never been opened.',
    compareChoose: 'Registration to compare',
    compareNone: 'Attest a registration first.',
    todayTitle: 'Today’s path',
    todaySend: 'Send a plain USDC payment',
    todayFailed: 'FAILED on the ledger · result {code}',
    todayNote:
      'Today: the account must be opened first, then the recipient must be online to sign the trustline, then the payment is sent. 3 steps, 2 need the recipient’s internet.',
    farfieldSend: 'Open and pay in one transaction',
    farfieldFirst: 'Send the plain payment first.',
    working: 'Working…',
    openingsIncludingRebinds: 'Openings (including rebinds)',
    applyDefault: 'Apply default amount',
    removeApproval: 'Remove',
    tokenLocked: 'A payment is pending or was already recorded for this address. A different token cannot replace it.',
    tokenRetired: 'This registration was replaced or removed. Ask for a new token.',
    writeBusy: 'A write is in progress. Wait for its result.',
    storageDamaged: 'The saved organisation is damaged. The original data is unchanged. A backup is stored under {key}.',
    backupFailed: 'The saved organisation is damaged. The original data is unchanged. There was no space or permission to save a backup.',
    stalePanel: 'The saved organisation changed in another tab. Reload this page before continuing.',
    checkingEarlier: 'Checking the earlier transaction…',
    earlierSuccess: 'The earlier transaction succeeded.',
    earlierFailed: 'The earlier transaction failed. Review the payment before trying again.',
    earlierExpired: 'The earlier transaction expired without reaching the ledger. Review it before trying again.',
    differentRecipient: 'This claim is now bound to another address. Refresh before paying.',
    staleClaim: 'The claim binding or tranche has changed. Refresh before paying.',
    alreadyOpen: 'This account is already open. The comparison requires an unopened address.',
    checkingAccount: 'Checking the address on Horizon…',
    accountUnknown: 'Horizon could not confirm that this address is unopened. Refresh to check again.',
    classicSuccess: 'The plain payment succeeded. The comparison has stopped.',
    classicOther: 'The comparison has stopped. Horizon reported {code}.',
    classicUnknown: 'The result could not be verified on Horizon. The comparison has stopped.',
    invalidWindow: 'Could not verify the transaction expiry. Nothing was sent.',
    pendingCodes: 'Outcome unknown for {codes}. Checking the earlier transaction…',
  },
} as const;

export const copy = strings.en;

const setupTransactionLabels: Readonly<Record<string, string>> = {
  buyUsdc: copy.steps['buy-usdc'],
  deploy: copy.steps.deploy,
  uploadWasm: copy.uploadWasm,
  fundXlm: copy.steps['fund-xlm'],
  fundUsdc: copy.steps['fund-usdc'],
  setOfficer: copy.steps['register-officer'],
};

export function setupTransactionLabel(id: string): string {
  return Object.hasOwn(setupTransactionLabels, id) ? setupTransactionLabels[id]! : copy.setupTransaction;
}

export function trancheCount(count: number): string {
  return fill(count === 1 ? copy.trancheCount.one : copy.trancheCount.other, { count });
}

/** Title of one batch in Results, while it is sent or after it was opened. */
export function batchTitle(kind: 'progress' | 'sent', label: { index: number; count: number; size: number }): string {
  const accounts = fill(label.size === 1 ? copy.accountCount.one : copy.accountCount.other, { count: label.size });
  return fill(kind === 'sent' ? copy.batchSent : copy.batchProgress, { ...label, accounts });
}

export function setupTransactionsSummary(count: number): string {
  return fill(copy.setupTransactions, { count });
}

/** Expiry line of a registration; without a ledger reference (offline) there is no date estimate. */
export function validUntilLine(ledger: number, date: string | undefined): string {
  return date === undefined ? fill(copy.validUntilLedger, { ledger }) : fill(copy.validUntil, { ledger, date });
}

export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}
