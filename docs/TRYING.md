# More ways to try Farfield

The [README](../README.md#try-it-yourself) has the two shortest routes: two tabs on the hosted site, and `npm run demo`. This page has the rest. Everything runs on Stellar testnet with throwaway keys. Keep every backup card, its 12 words and its secret key private all the same.

- [With your phone and the hosted site](#with-your-phone-and-the-hosted-site)
- [Field setup, no internet at all](#field-setup-no-internet-at-all)
- [One computer, two local tabs](#one-computer-two-local-tabs)
- [Paying without the comparison](#paying-without-the-comparison)
- [A second person in the same browser](#a-second-person-in-the-same-browser)
- [Six phone checks for the field demo](#six-phone-checks-for-the-field-demo)
- [When testnet is expensive](#when-testnet-is-expensive)

## With your phone and the hosted site

1. **Phone.** Open the [recipient page](https://www.farfield.cash/recipient.html) while online and wait for **Ready offline on this phone**. The first visit needs internet. Turn on airplane mode, switch off Wi-Fi if it stays on, then close the tab and reopen the same address. Choose **Create my key**, save the private backup card, tick **I saved my backup** and choose **Continue**.
2. **Laptop.** With the phone still in airplane mode, leave the registration QR on screen. In the [HTTPS organisation panel](https://www.farfield.cash/org.html), choose **Start a demo organisation** and wait for **Organisation ready.** Use **Scan QR** in **Field officer** to scan the registration QR with the laptop camera. Keep the backup card private.

Follow [steps 6–7 of the field walkthrough](#field-setup-no-internet-at-all) to attest and pay. Once the phone is online with the recipient page open, the balance appears by itself, usually within half a minute. **Refresh** reads it at once.

If the page says **This browser could not save the page for offline use**, try it in Chrome or Safari itself rather than inside another app.

## Field setup, no internet at all

The phone stays off the internet from its first visit. The field officer’s laptop serves the page over local Wi-Fi. This path was tried on a real Android phone in Chrome.

For local runs, use Node.js 22.12 or newer and run `npm install` once from the repository root. In Windows PowerShell, use `npm.cmd` if the script execution policy blocks `npm`. The compiled contract is included.

1. While online, run `npm run kiosk` on the laptop. Keep the process running. The first launch saves a ledger reference for later offline starts. The terminal prints the panel address and a QR for each local network address.
2. On the laptop open [Organisation panel](http://localhost:8080/org) and choose **Start a demo organisation**. Wait for **Organisation ready.** The panel creates its own test keys and contract.
3. Disconnect the internet but keep the laptop's local Wi-Fi running. Put the phone in airplane mode, enable Wi-Fi and join that network. Scan the terminal QR for the network or type the corresponding address. The phone should show **Offline page · no internet requests**.
4. The page opens in the phone's language; **Language** on the first screen changes it. Tap **Create my key**. Save the private backup card, check **I saved my backup** and tap **Continue**. Keep the card, its 12 words and its secret key private.

   <img src="img/recipient-backup.png" alt="Backup card with a QR code, 12 recovery words, the address code and the secret key" width="300">

   *The backup card. Throwaway test key, used for this screenshot only.*
5. The phone sends the registration token to the laptop. If delivery fails, use **Scan QR** in **Field officer** to read the registration QR. Compare the four digits on both screens. Inspect **What the recipient signed**.

   <img src="img/recipient-registration.png" alt="Phone registration screen with the registration QR and the four-digit code" width="300">

   *The phone's registration screen: QR, four-digit code and delivery to the kiosk.*

   ![Field officer view with an incoming registration and the signature inspector](img/officer-inbox.png)

   *The officer's inbox: the same code, the address and what the recipient signed.*
6. Enter a **Programme number** such as `HH-0042`, then choose **Attest**. The hosted panel fills in an example. The phone can now be switched off.
7. With the laptop online, choose **Go to the comparison** in the guide. **Send a plain USDC payment** fails on the ledger, and **Open and pay in one transaction** opens the same address and pays it. To pay directly instead, see [Paying without the comparison](#paying-without-the-comparison).
8. Under **Paid**, enter a second amount and choose **Pay next tranche**. The payment count increases without another scan.

To inspect the offline step, check the phone page's response headers and network requests in browser developer tools. The local network response sets `connect-src 'self'`. The registration POST goes back to the kiosk.

## One computer, two local tabs

Run `npm run kiosk`. Open the [panel](http://localhost:8080/org) and the [recipient page](http://localhost:8080/) in the same browser. If port 8080 is busy, start the kiosk with another port, for example `FARFIELD_KIOSK_PORT=8090 npm run kiosk` (PowerShell: `$env:FARFIELD_KIOSK_PORT=8090; npm.cmd run kiosk`), and use the port it prints.
Start the organisation, choose **Create my key** in the recipient tab and save the card. This page uses Horizon and shows that the account is still unopened.
Choose **Send to the organisation panel in this browser**. Check the matching code and follow [steps 6–7 of the field walkthrough](#field-setup-no-internet-at-all). The balance appears in the recipient tab by itself.

## Paying without the comparison

Open **Programme manager**, select the row, enter an amount such as 4.5 USDC and choose **Send selected**. Open the transaction under **Results**. Look for the account, trustline and credit together. Several rows can be selected at once.

![Programme manager view with contract counters, the ready-to-pay table and the opening result](img/manager-payout.png)

*The manager's view after an opening: counters, the next registrations ready to pay and the result line.*

The comparison needs a registration that has not been paid, so run it before **Send selected** or register one more person.

## A second person in the same browser

On the hosted site, once the panel has the first registration, the recipient page offers **Register another person (demo)** while the panel is open in another tab. The first person's key stays where it is: **Back to the first person** returns to it, and both people are still there after the tab is closed and opened again. It is offered only where a panel in the same browser has answered, and never on the kiosk page.

## Six phone checks for the field demo

1. Open the hosted recipient page in Safari on an iPhone with a fresh browser profile. Create a test key and save its backup.
2. Reload before ticking **I saved my backup**. Confirm that the backup step resumes.
3. On a laptop, start the kiosk and organisation while online. Disconnect the internet but keep the local Wi-Fi running. Use the phone to register on the kiosk page and compare the code with the officer.
4. Attest while disconnected. Reconnect the laptop and send the first payment with the phone offline.
5. On a second device, open the HTTPS recipient page. Scan the kiosk backup card privately, compare the address and code, restore and check the balance.
6. Start restoring the other test card. Review the different address, cancel and check that the original account is still selected.

## When testnet is expensive

Almost all of an opening's fee is rent for the records it stores, and each network prices rent by how much it already holds. Testnet passed its target size in the morning of 22 December 2026: an opening that had cost 0.27 test XLM cost 13 less than two hours later. By mainnet's settings, read the same day, the rent for the same records is about 0.03 XLM. `npm run rent` reads both prices again.

- **Funding.** Friendbot gives 10,000 free test XLM to a new account. When that would not pay for enough openings, setup [merges up to five friendbot accounts](../src/core/org-setup.ts) into the account that pays.
- **Shared contract code.** Every demo organisation deploys the same code, which testnet keeps only while its rent is paid. On 22 December we [paid 120 days of it in test XLM](https://stellar.expert/explorer/testnet/tx/ae248fdf59a0107ae1b19797aa2c45e3739957b1a24c16579e464db33ac35ebc), so that a new organisation does not have to.
- **Too expensive or down.** A step that the paying account cannot afford is not sent. The panel then points to the [recorded run](https://www.farfield.cash/recorded.html), and `npm run evidence:verify` checks the published transactions without a network.
