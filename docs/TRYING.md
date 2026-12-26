# More ways to try Farfield

The [README](../README.md#try-it-yourself) has the two shortest routes: one tab on the hosted site with a practice phone, and `npm run demo`. This page has the rest. Everything runs on Stellar testnet with throwaway keys. Keep every backup card, its 12 words and its secret key private all the same.

- [With your phone and the hosted site](#with-your-phone-and-the-hosted-site)
- [Field setup, no internet at all](#field-setup-no-internet-at-all)
- [Two tabs instead of the practice phone](#two-tabs-instead-of-the-practice-phone)
- [One computer, two local tabs](#one-computer-two-local-tabs)
- [Several people at once](#several-people-at-once)
- [Export the payments](#export-the-payments)
- [After the first payment](#after-the-first-payment)
- [A second person in the same browser](#a-second-person-in-the-same-browser)
- [Six phone checks for the field demo](#six-phone-checks-for-the-field-demo)
- [When testnet is expensive](#when-testnet-is-expensive)

## With your phone and the hosted site

1. **Phone.** Open the [recipient page](https://www.farfield.cash/recipient.html) while online and wait for **Ready offline on this phone**. The first visit needs internet. From then on the page works with no signal. To see that at your desk, turn on airplane mode, switch off Wi-Fi if it stays on, then close the tab and reopen the same address. Choose **Create my key**, save the private backup card, tick **I saved my backup** and choose **Continue**.
2. **Laptop.** With the phone still in airplane mode, leave the registration QR on screen. Open [the app](https://www.farfield.cash/org.html), choose **Start**, then **Scan their code**, and hold the registration QR in front of the laptop camera. The browser asks once whether the page may use the camera to scan QR codes. Keep the backup card private.

Follow [steps 6–8 of the field walkthrough](#field-setup-no-internet-at-all) to approve and pay. Once the phone is online with the recipient page open, the balance appears by itself, usually within half a minute. **Refresh** reads it at once.

If the page says **This browser could not save the page for offline use**, try it in Chrome or Safari itself rather than inside another app.

## Field setup, no internet at all

The phone stays off the internet from its first visit. The field officer’s laptop serves the page over local Wi-Fi. This path was tried on a real Android phone in Chrome.

For local runs, use Node.js 22.12 or newer and run `npm install` once from the repository root. In Windows PowerShell, use `npm.cmd` if the script execution policy blocks `npm`. The compiled contract is included.

1. While online, run `npm run kiosk` on the laptop. Keep the process running. The first launch saves a ledger reference for later offline starts. The terminal prints the app's address and a QR for each local network address.
2. On the laptop open [the app](http://localhost:8080/org) and choose **Start**. The line at the top shows how long the setup still takes; wait until it is gone. The app creates its own test keys and contract.
3. Disconnect the internet but keep the laptop's local Wi-Fi running. To stand in for a village with no signal, put the phone in airplane mode and turn Wi-Fi back on. Then join that network. Scan the QR code on the laptop's **Register** step, or type the address under it. The phone should show **Offline page · no internet requests**.
4. The page opens in the phone's language; the list at the top of the page changes it. Tap **Create my key**. Save the private backup card, check **I saved my backup** and tap **Continue**. Keep the card, its 12 words and its secret key private.

   <img src="img/recipient-backup.png" alt="Backup card with a QR code, 12 recovery words, the address code and the secret key" width="300">

   *The backup card, drawn with a public test phrase that holds nothing. Yours stays private.*
5. The phone sends the registration token to the laptop, and the app goes on to **Approve** by itself. If delivery fails, use **Scan their code** to read the registration QR. Compare the four digits on both screens. **Details** shows what the recipient signed.

   <img src="img/recipient-registration.png" alt="Phone registration screen with the registration QR and the four-digit code" width="300">

   *The phone's registration screen: the four-digit code, the QR, and the line that says the officer's laptop has it.*

   ![The Approve step: the four-digit code, the programme number and the Approve button](img/officer-inbox.png)

   *The Approve step: the same code, the programme number, and what the recipient signed under **Details**.*
6. Enter a **Programme number** such as `HH-0042`, then choose **Approve**. The hosted app fills in an example. The phone can now be switched off.
7. With the laptop online, choose **Pay 37.42 USDC**. To see first why today's path opens the account before it pays, choose **See why a plain payment fails**: **Send a plain USDC payment** is refused on the ledger, and **Open and pay 37.42 USDC in one transaction** opens the same address and pays it.
8. Under **Pay again**, enter a second amount and choose **Pay again**. The payment count increases without another scan. With two or more people paid, tick those who get the next payment, or **Select all**, and pay them in one transaction.

To inspect the offline step, check the phone page's response headers and network requests in browser developer tools. The local network response sets `connect-src 'self'`. The registration POST goes back to the kiosk.

## Two tabs instead of the practice phone

Choose **Start** in [the app](https://www.farfield.cash/org.html). At **Register**, open **Details** and choose **Open the recipient page in a new tab**, or open the [recipient page](https://www.farfield.cash/recipient.html) yourself in the same browser. Create a key there, save the private backup card and choose **Send to the organisation panel in this browser**. The app shows the matching code by itself.

## One computer, two local tabs

Run `npm run kiosk`. Open [the app](http://localhost:8080/org) and the [recipient page](http://localhost:8080/) in the same browser. If port 8080 is busy, start the kiosk with another port, for example `FARFIELD_KIOSK_PORT=8090 npm run kiosk` (PowerShell: `$env:FARFIELD_KIOSK_PORT=8090; npm.cmd run kiosk`), and use the port it prints.
Choose **Start** in the app, then **Create my key** in the recipient tab, and save the card. This page uses Horizon and shows that the account is still unopened.
Choose **Send to the organisation panel in this browser**. Check the matching code and follow [steps 6–8 of the field walkthrough](#field-setup-no-internet-at-all). The balance appears in the recipient tab by itself.

## Several people at once

Everyone who is approved comes selected to the **Pay** step, and the button shows the total. Clear the box of anyone who should wait. **Details** holds an amount for each person, the first payment limit and what the contract still holds. After the payment, **What the payment did** has the transaction: look for the account, trustline and credit together.

![The Pay step with several approved people, one amount and the total on the button](img/manager-payout.png)

*The Pay step: who is paid, one amount for each, and the total on the button.*

The comparison needs someone who is approved and not paid yet, so open it before you pay or register one more person.

## Export the payments

Once somebody is paid, choose **Export payments (CSV)** at the foot of the **Pay** step. The app looks up every payment on Horizon and writes one row for each. If any payment cannot be read, or a transaction is still being confirmed, it makes no file.

The first seven columns have the names used by the Stellar Disbursement Platform's payment export: `Receiver.ExternalID` (the programme number), `ReceiverWallet.Address`, `Amount`, `Asset.Code`, `Asset.Issuer`, `StellarTransactionID` and `Status`. `Tranche` and `LedgerClosedAt` are added. The programme number and amount come from the app; success and time come from the ledger. People opened in one batch share a transaction ID, so the ID and the address together identify a row.

To pay the same people later from the Stellar Disbursement Platform, make its [file for existing wallet addresses](https://github.com/stellar/stellar-disbursement-platform-backend/blob/7.2.0/internal/integrationtests/resources/disbursement_instructions_phone_with_wallet.csv) with one row for each person: `id` is our `Receiver.ExternalID` and `walletAddress` is our `ReceiverWallet.Address`. Add `amount` and the person's `phone` or `email` yourself, because Farfield does not collect them. Our file cannot be uploaded there as it is.

The file links programme numbers to public addresses. Keep it private.

The [example report](https://www.farfield.cash/report.html) shows the same file for eight fictional households on testnet. `npm run evidence:verify` checks its transactions, and `npm run example:programme` runs a programme like it. That command replaces `src/site/example-programme.json`; run `npm run evidence:freeze` after it to keep the new ledger records.

## After the first payment

Open the online recipient page over HTTPS or on [localhost](http://localhost:8080/). On a different device or site, choose **I already have a backup card**.
Select the card image, scan its private QR or enter the 12 words. Check the full address and four-digit code before choosing **Confirm and restore key**, then **Open my account**. If a different key is already saved, review the replacement and keep its backup before you confirm.

- **Refresh** reads the balance and recent payments from Horizon.
- **Move** sends USDC to an open Stellar account that can receive it. Choose **Review payment**, expand **Stellar address** and check the full destination, amount, memo and fee before choosing **Send**.
  If the destination has almost no spendable XLM, Move adds 0.01 XLM to the same transaction so the other wallet can pay its own fees. See the [exact thresholds](SECURITY-MODEL.md#field-server-and-recipient-checks).
- The account is a standard Stellar account. Its secret key was imported into the Varial wallet (formerly Freighter) on testnet, and the imported account showed the same balance. The backup card shows that secret key next to the 12 words.
- **Cash out** signs in to the SDF test anchor with SEP-10 and starts a SEP-24 withdrawal. Complete the anchor's form with test data and confirm the payment. Flow 5a records the anchor status and elapsed time in the [run report](EVIDENCE.md#flows).

## A second person in the same browser

On the hosted site, once the panel has the first registration, the recipient page offers **Register another person (demo)** while the panel is open in another tab. The first person's key stays where it is: **Back to the first person** returns to it, and both people are still there after the tab is closed and opened again. It is offered only where a panel in the same browser has answered, and never on the kiosk page.

## Six phone checks for the field demo

1. Open the hosted recipient page in Safari on an iPhone with a fresh browser profile. Create a test key and save its backup.
2. Reload before ticking **I saved my backup**. Confirm that the backup step resumes.
3. On a laptop, start the kiosk and organisation while online. Disconnect the internet but keep the local Wi-Fi running. Use the phone to register on the kiosk page and compare the code with the officer.
4. Approve while disconnected. Reconnect the laptop and send the first payment with the phone offline.
5. On a second device, open the HTTPS recipient page. Scan the kiosk backup card privately, compare the address and code, restore and check the balance.
6. Start restoring the other test card. Review the different address, cancel and check that the original account is still selected.

## When testnet is expensive

Almost all of an opening's fee is rent for the records it stores, and each network prices rent by how much it already holds. Testnet passed its target size in the morning of 22 December 2026: an opening that had cost 0.27 test XLM cost 13 less than two hours later. On 23 December the [opening in the recorded run](https://stellar.expert/explorer/testnet/tx/67d82803d7b1f88dab9f1263575634efd84e153a683a8a1d1c612f7b1a648fcf) cost 0.03. By mainnet's settings, read on 22 December, the rent for the same records is about 0.03 XLM. `npm run rent` reads both prices again. In a batch the fee is shared: [29 accounts opened together](https://stellar.expert/explorer/testnet/tx/d7761f11b1c9a702d77f7211df6fbdbd55e0c7fa387f8c91970a076cd8789730) on 18 December cost 0.17 XLM each, and the next payment to one person 0.002.

- **Funding.** Friendbot gives 10,000 free test XLM to a new account. When that would not pay for enough openings, setup [merges up to five friendbot accounts](../src/core/org-setup.ts) into the account that pays.
- **Shared contract code.** Every demo organisation deploys the same code, which testnet keeps only while its rent is paid. On 22 December we [paid 120 days of it in test XLM](https://stellar.expert/explorer/testnet/tx/ae248fdf59a0107ae1b19797aa2c45e3739957b1a24c16579e464db33ac35ebc), so that a new organisation does not have to.
- **Too expensive or down.** A step that the paying account cannot afford is not sent. The panel then points to the [recorded run](https://www.farfield.cash/recorded.html), and `npm run evidence:verify` checks the published transactions without a network.
