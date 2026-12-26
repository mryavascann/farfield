import { PRODUCT_NAME } from '../core/brand';
import type { SetupStepId } from '../core/org-setup';
import type { Step } from './model';

/** Every text the organisation panel shows, in one table. `{name}` marks a value. */
export const strings = {
  en: {
    pageTitle: `${PRODUCT_NAME} · Organisation panel`,
    heading: 'Organisation panel',
    testnet: 'Test network',
    keysNote: 'Test keys, kept only in this browser.',
    configError: `This panel has no valid TESTNET settings. Open it from the field kiosk or the ${PRODUCT_NAME} website.`,
    storageError: 'This browser cannot save the panel. Allow site storage and reload.',

    // first visit
    startTitle: ['Register people.', 'Pay them.'],
    startText: 'They sign up with no signal, you approve it, the money arrives.',
    setupStart: 'Start',
    startNote: 'Test network, no real money.',

    // the three steps
    stepsLabel: 'Steps',
    stepNames: { register: 'Register', approve: 'Approve', pay: 'Pay' } satisfies Record<Step, string>,
    waitingCount: '{count} waiting',
    details: 'Details',
    opensItself: 'This button opens by itself within the time shown above.',

    // menu
    menu: 'Menu',
    howItWorks: 'How it works',
    recordedRunLink: 'See a recorded example',
    codeLink: 'Code on GitHub',
    compareLink: 'See why a plain payment fails',
    contractLink: 'View the contract',
    reset: 'Start over',
    resetWarning: 'This deletes the test keys and everyone registered from this browser.',
    contractStays: 'The contract stays on the test network.',
    resetConfirm: 'Delete and start over',
    cancel: 'Cancel',

    // setup, in the background
    setupTitle: 'Your test organisation',
    setupIntro:
      'Start creates fresh test keys in this browser, funds them from the testnet faucet, buys test USDC, deploys your own copy of the contract and registers a field officer. No real money is involved.',
    setupRunning: 'Setting up… about {seconds} s left.',
    setupDone: 'Organisation ready.',
    setupFailed: 'Stopped at “{step}”: {message}',
    setupRetry: 'Try again',
    setupNoAnswer: 'the test network did not confirm this step in time.',
    setupInterrupted: 'this page was closed or opened in another tab during this step.',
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
    setupTransactions: 'What Start set up ({count})',
    contract: 'Contract',

    // register
    registerTitle: 'Let them scan this with their phone.',
    pictures: {
      hosted: ['Page opens', 'Works with no signal', 'A code appears'],
      kiosk: ['Same Wi-Fi', 'Page opens', 'A code appears'],
    },
    phoneQr: 'QR code for {url}',
    phoneOther: 'Other addresses of this computer',
    phoneNoAddress: 'No local network address is available. Connect this computer to Wi-Fi to register a phone.',
    phoneWifi: 'This computer serves the page. No internet needed.',
    openRecipient: 'Open the recipient page in a new tab',
    testOffline: 'To test it without a signal: open the page on a phone, wait for “Ready offline on this phone”, then turn on airplane mode.',
    scan: 'Scan their code',
    scanStop: 'Stop camera',
    scanStarting: 'Starting the camera…',
    scanHint: 'Hold the code on their phone in front of the camera.',
    cameraDenied: 'Camera permission was refused. Allow it, or paste the token under Details.',
    cameraMissing: 'No camera is available. Paste the token under Details.',
    cameraFailed: 'Could not use the camera. Paste the token under Details.',
    pasteLabel: 'Paste a token',
    pasteAdd: 'Add',
    inboxKiosk: 'Phones on this network register here by themselves.',
    inboxKioskError: 'Could not read the kiosk inbox. Retrying.',
    inboxHosted: 'A recipient tab open in this browser can send its registration here too.',

    // practice phone
    practiceOpen: 'Use a practice phone',
    practiceName: 'Practice phone',
    practiceTitle: 'Now you hold the phone.',
    practiceText: 'Press what it shows you. This page goes on by itself.',
    practiceDone: 'This phone is registered.',
    practiceOwed: 'Pay {code} first, then hand the phone on.',
    practiceNew: 'New person',
    practiceClose: 'Put away',
    practiceFailed: 'The practice phone cannot open inside this page.',
    appItself: 'This is the app: a team does these three steps for each person.',
    realPhone: 'Use a real phone',

    // what arrives
    added: 'Registration added: code {code}.',
    addedFromTab: 'Registration received from a recipient tab: code {code}.',
    tokenInvalid: 'This is not a valid {product} registration token ({code}).',
    tokenWrongContract: 'This token is for a different USDC contract.',
    tokenExpired: 'This registration expired at ledger {ledger}. Ask the recipient to register again.',
    tokenDuplicate: 'This registration is already here (code {code}).',
    tokenTooLong: 'This registration is valid for longer than the network allows. The date on the phone may be wrong. Ask the recipient to check it and register again.',
    tokenLocked: 'A payment is pending or was already recorded for this address. A different token cannot replace it.',
    tokenRetired: 'This registration was replaced or removed. Ask for a new token.',
    noOrganisation: 'Press Start first.',

    // approve
    approveTitle: 'Is this the code on their phone?',
    askCode: 'Ask the recipient: is your code {code}?',
    refLabel: 'Programme number',
    refHint: 'An example. Type your own.',
    refHintField: 'From your programme list, such as HH-0042.',
    attest: 'Approve',
    attestWaits: 'Approve opens after the setup',
    wrongCode: 'Not this code',
    wrongCodeNotice: 'Code {code} is not approved. Scan the code on their phone.',
    wrongCodePractice: 'Code {code} is not approved. The practice phone starts again.',
    signedShort: 'They agreed to receive USDC. Nothing else.',
    alsoWaiting: 'Also waiting',
    showWaiting: 'Show code {code}',
    noneWaiting: 'Nobody is waiting.',
    registerSomeone: 'Register someone',
    goPay: 'Go to Pay',
    attestedTitle: 'Approved',
    attestedLine: 'Code {code} · {ref}',
    approvedNotice: 'Approved: code {code} · {ref}',
    removeApproval: 'Remove',
    address: 'Address {address}',
    validUntil: 'Valid until ledger {ledger} (about {date})',
    validUntilLedger: 'Valid until ledger {ledger}',
    inspectorTitle: 'What the recipient signed',
    signedTrust: 'Signed: accept USDC (trust).',
    signedAmount: 'Amount: none.',
    signedSender: 'Sender: none.',
    signedOrg: 'Organisation contract: none.',
    rawToken: 'Raw token',
    claimHash: 'Claim hash {hash}',
    hashNote: 'Only this hash goes on chain.',
    refEmpty: 'Enter the programme number.',
    refControl: 'Remove control characters from the programme number.',
    refClaimError: 'Could not calculate the claim ID. Check the programme number and organisation settings.',
    refTooLong: 'Use at most 64 characters.',
    refInUse: 'This programme number is already given to another registration.',
    source: { kiosk: 'from the kiosk', paste: 'pasted', scan: 'scanned', tab: 'from a recipient tab' },

    // pay
    payTitle: { one: 'How much do they get?', other: 'How much does each get?' },
    amountLabel: 'Amount for each person (USDC)',
    select: 'Select code {code}',
    selectAll: 'Select all',
    paySelected: 'Pay {total} USDC',
    payIncomplete: 'Pay',
    sending: 'Sending… keep this page open.',
    rolesNote: 'In the field, the field officer approves and the programme manager pays.',
    sharedNote:
      'Here, the officer and the manager share this browser. In the field they are different people and devices, and the contract requires both signatures.',
    noReady: 'Nobody to pay yet.',
    goApprove: 'Approve someone',
    amountsTitle: 'Amount per person',
    columns: ['Code', 'Programme number', 'Address', 'Amount (USDC)'],
    amountFor: 'Amount (USDC) for code {code}',
    capNote: 'First payment limit set in the contract: {cap} USDC.',
    batchNote: 'Up to {max} new accounts fit in one transaction. Larger selections are split.',
    selectionEmpty: 'Select at least one person.',
    selectionUsdc: 'The selection needs {total} USDC; the contract holds {have} USDC.',
    selectionXlm: 'The contract has XLM for {count} more accounts.',
    codeProblem: 'Code {code}: {text}',
    amountFormat: 'Enter an amount like 4.5, with a dot and up to 7 decimals.',
    amountZero: 'Enter an amount greater than zero.',
    amountCap: 'Above the first payment limit of {cap} USDC.',
    amountUsdc: 'The contract holds only {have} USDC.',
    newOrganisation: 'Start a new test organisation',
    notSent: 'The payment was not sent. You can press the button again.',

    // contract
    countersTitle: 'Contract',
    openingsIncludingRebinds: 'Openings (including rebinds)',
    totalPaid: 'Total paid (USDC)',
    contractXlm: 'Contract XLM',
    contractUsdc: 'Contract USDC',
    capacity: 'Openings left',
    refresh: 'Refresh',
    refreshing: 'Reading the contract…',
    countersError: 'Could not read the contract. {message}',
    updated: 'Updated {time}',

    // results
    resultsTitle: 'What the payment did',
    batchProgress: 'Transaction {index} of {count}: {accounts}',
    batchSent: 'Transaction {index} of {count}: {accounts} opened',
    againProgress: 'Transaction {index} of {count}: {people}',
    againSent: 'Transaction {index} of {count}: {people} paid again',
    batchFailed: 'Transaction {index} of {count} failed. {text}',
    peopleCount: { one: '{count} person', other: '{count} people' },
    accountCount: { one: '{count} account', other: '{count} accounts' },
    effectAccount: 'Account created',
    effectTrustline: 'USDC trustline created',
    effectCredit: '{amount} USDC credited',
    effectSummary: 'This account did not exist one transaction earlier.',
    viewTransaction: 'View transaction',
    txLink: 'transaction',
    effectsChecking: 'Checking the effects on Horizon…',
    effectsMissing: 'Horizon does not show all three effects yet: {problems}',

    // paid
    paidTitle: 'Paid',
    paidOnPhone: {
      one: 'Code {code}. Their phone shows it once it is online.',
      other: '{count} people. Their phones show it once they are online.',
      practice: 'Code {code}. Their phone shows it now.',
    },
    nextPerson: 'Next person',
    payAgainTitle: 'Pay again',
    nextTranche: 'Pay again',
    payChosen: { one: 'Pay {count} person again: {total} USDC', other: 'Pay {count} people again: {total} USDC' },
    payChosenNone: 'Pay the selected again',
    nextAmount: 'Next amount (USDC) for code {code}',
    noRecipientSignature: 'No signature needed from them.',
    paidRow: 'Code {code} · {ref} · {address}',
    trancheCount: { one: '{count} payment', other: '{count} payments' },
    paidTotals: '{tranches} · {total} USDC in total',
    exportPayments: 'Export payments (CSV)',
    exportNote: 'The file links programme numbers to addresses. Keep it private.',
    exportReading: 'Reading each payment from the ledger…',
    exportDone: { one: '{count} payment exported.', other: '{count} payments exported.' },
    exportBusy: 'A transaction was still on its way, so no file was made. Export again once it is confirmed.',
    exportFailed: 'Could not read every payment from the ledger, so no file was made. Try again.',
    lastOpening: 'First payment: ',
    lastTranche: 'Payment {tranche}: ',
    trancheSent: 'Payment {tranche} sent: {amount} USDC credited.',
    unbind: 'Unbind',
    unbindWarning:
      'Unbinding frees this programme number so a new registration can be paid for it (for example, if the wrong phone was registered). Payment history stays on the contract; no money moves.',
    unbindConfirm: 'Unbind the claim',
    unbound: 'Unbound. The programme number can be approved for a new registration.',
    unboundTitle: 'Unbound',
    recordedRun: 'The live test network did not complete this step. A recorded run shows the same steps with real testnet transactions.',

    // comparison
    compareTitle: 'Why a plain payment fails',
    compareIntro: 'Two payments to the same new address.',
    compareCode: 'Code {code}.',
    compareChoose: 'Person to compare',
    compareNone: 'This needs one approved person who has not been paid.',
    todayTitle: 'Today',
    todaySend: 'Send a plain USDC payment',
    todayVerdict: 'Refused',
    todayFailed: 'FAILED on the ledger · result {code}',
    todayNote:
      'Today: the recipient registers online, one transaction opens the account with its trustline, and a second one pays. 2 transactions, and registering needs the recipient’s internet.',
    farfieldSend: 'Open and pay {amount} USDC in one transaction',
    farfieldFirst: 'Then this one.',
    working: 'Working…',
    backToPay: 'Back to Pay',
    alreadyOpen: 'This account is already open. The comparison requires an unopened address.',
    checkingAccount: 'Checking the address on Horizon…',
    accountUnknown: 'Horizon could not confirm that this address is unopened. Refresh to check again.',
    classicSuccess: 'The plain payment succeeded. The comparison has stopped.',
    classicOther: 'The comparison has stopped. Horizon reported {code}.',
    classicUnknown: 'The result could not be verified on Horizon. The comparison has stopped.',

    // writes and storage
    writeBusy: 'A write is in progress. Wait for its result.',
    storageDamaged: 'The saved organisation is damaged. The original data is unchanged. A backup is stored under {key}.',
    backupFailed: 'The saved organisation is damaged. The original data is unchanged. There was no space or permission to save a backup.',
    stalePanel: 'The saved organisation changed in another tab. Reload this page before continuing.',
    reload: 'Reload this page',
    noTestUsdc: 'The test network has no USDC to sell right now. This is the test market, not your organisation. Try again in a few minutes.',
    usdcTooDear: 'Test USDC costs more XLM right now than this organisation has. Try again in a few minutes.',
    tooLate: 'The test network took too long, so this did not go through. Try again.',
    contractNotFound: 'The test network did not find the contract. Try again.',
    organisationGone: 'This organisation is no longer on the test network, which is reset from time to time. Start a new one: it takes about a minute.',
    checkingEarlier: 'Checking the earlier transaction…',
    earlierSuccess: 'The earlier transaction succeeded.',
    earlierFailed: 'The earlier transaction failed. Review the payment before trying again.',
    earlierExpired: 'The earlier transaction expired without reaching the ledger. Review it before trying again.',
    differentRecipient: 'This claim is now bound to another address. Refresh before paying.',
    staleClaim: 'The claim binding or tranche has changed. Refresh before paying.',
    invalidWindow: 'Could not verify the transaction expiry. Nothing was sent.',
    pendingCodes: 'Outcome unknown for {codes}. Checking the earlier transaction… This usually takes up to two minutes. Nothing is paid twice.',
    pendingTitle: 'Checking the payment',
    notPaidTitle: 'Not paid this time',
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

export function againTitle(kind: 'progress' | 'sent', label: { index: number; count: number; size: number }): string {
  const people = fill(label.size === 1 ? copy.peopleCount.one : copy.peopleCount.other, { count: label.size });
  return fill(kind === 'sent' ? copy.againSent : copy.againProgress, { ...label, people });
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
