# Website enquiries in MSG91 Hello

This branch is for review. Database and worker modes default to **off**. Never use a ChatGPT session, staff browser login or a campaign credential to run this service. The website can offer a customer-initiated chat even with the sender off. A tap opens WhatsApp and the enquirer chooses whether to send.

## Scope and ownership

Keep the original lead and assignment in Ops. Eligible new website enquiries receive a reference beginning with SK-. Staff can paste the complete reference into Ops search under their existing lead permissions. It never confers access. Do not use the reference for identity verification.

| Website event | Intended Hello owner |
| --- | --- |
| Holiday EMI enquiry | Jaya |
| Agent quote, contact, demo, trip review and trip pricing | Shibani |
| Insurance query or insurance-flagged contact | Ayushi |
| Email-only requests, including developer forms | Manual follow-up in Ops. The enquirer can open chat. |
| Anonymous upload or unpriced draft without contact, import or staff edit | No outbound job |

A mobile number and a separate, explicit WhatsApp opt-in are both required for automated contact. A phone number alone proves neither consent nor ownership. Before widening a pilot, review abuse protections on public forms and check the shared opt-out process. This service only suppresses website acknowledgements. It cannot enforce opt-outs in unrelated systems.

## Release order

1. Review the [isolated database draft](https://lovable.dev/projects/f3637cff-ff4a-4ee4-be18-4feb3d95829c?thread=thr_yg4cits1uvx7). It contains tracked Drizzle migrations 0006 and 0007 including the generated metadata. Land them through the project migration process once, confirm the new private settings row is off and check authenticated Ops access. No replay of held rows.
2. Deploy the receipt-checked capture-traveler-contact function, website-hello relay and website code together after the SQL is present. Verify the existing staff and website smoke tests and security findings. Open a saved enquiry, check status and try an authorized reference search. Leave the sender off.
3. Run one copy of Node 24 on an approved SanKash host with a stable outbound IP. Start with `node services/website-hello/worker.mjs` from the repo root. Use a service manager with automatic restart and monitoring. Use a separate OS account. Do not put operational secrets in the checkout, CI logs, URLs, tickets, chat, the browser or frontend environment.
4. Generate a dedicated Ed25519 signing key pair on the worker host using its key manager. Mount the private key there as a read-only PKCS8 PEM file accessible only to the service. Put just its 32-byte raw public key (standard base64) in the website function setting `WEBSITE_HELLO_WORKER_PUBLIC_KEY`. Use a different pair per environment and keep clocks synchronized. Invalid or unsigned calls fail closed. No Supabase service key leaves the website backend.
5. Register a dedicated, scoped MSG91 key for the approved server IP with WhatsApp template send and Hello ticket lookup and assignment. Keep the organisation-wide IP rules, OTP, campaigns, inbox settings, staff accounts and other webhooks unchanged. Use the host's secret manager. Verify the key's available inboxes and sender before enabling sends. Never use a personal agent session as a workaround.
6. Route only HTTPS POST `/website-hello/inbound` through the host's TLS proxy to loopback port 9182. Rate-limit, cap bodies to 16 KiB and exclude request bodies, credentials and phone query strings from logs and tracing. Use a separate inbound webhook for the SanKash WhatsApp number ending 6006, scoped to customer text. Confirm the provider securely substitutes and JSON-escapes fields. Send the independent shared hook value as `x-sk-website-hook`. Avoid duplicating other inbox traffic. The worker discards unrelated text. A STOP is sent to the website as a suppression request with the number alone. An exact reference in an inbound message creates a short-lived local matching hint. Failures need monitoring and a verified retry process.
7. Confirm template name, language, Utility approval and variables in MSG91. A change to the approved text or category requires review. Verify the first pilot with an approved staff number and explicit go-ahead for a single send. Do not use a real customer in testing.

### Server settings

| Name | Value |
| --- | --- |
| WEBSITE_HELLO_URL | Exact HTTPS website relay URL ending in /functions/v1/website-hello |
| WEBSITE_HELLO_KEY_FILE | Path to the private signing key mounted on the worker |
| WEBSITE_HELLO_HOOK | Independent random header secret with at least 32 bytes of entropy |
| MSG91_AUTHKEY | Dedicated sender credential available only to this worker |
| WEBSITE_HELLO_MODE | off, pilot or live. Keep off until authorised. |
| WEBSITE_HELLO_APPROVED_TEMPLATE | Leave blank until actual approval of sk_website_enquiry_v1 in English en |
| WEBSITE_HELLO_PILOT_HASH | Lowercase SHA-256 hex of the approved ten-digit staff mobile during pilot |

Sample inbound webhook body

```json
{"kind":"website_whatsapp_inbound_v1","customerNumber":"{{customerNumber}}","integratedNumber":"{{integratedNumber}}","text":"{{text}}"}
```

### Acceptance and stop conditions

- Test offline with `npm test`, `node --test supabase/tests/*.test.mjs` and `npm run build`. Provider, user and routing data in automated tests are synthetic. Never enable a listening public port for these tests.
- Exercise the authenticated STOP webhook before any pilot and verify suppression in Ops. Confirm normal lead capture with the worker offline. Ensure no previous queued rows are eligible when changing settings.
- For an authorised staff pilot only, set the database mode to pilot, a fresh start timestamp, matching pilot hash and daily maximum 1. Set the worker to pilot for the same number. Submit one new opted-in enquiry. Compare timestamps for Ops save, provider acceptance, actual delivery, any open Hello ticket before reply, first reply and verified owner. A successful provider request does not prove delivery or ticket creation. Confirm a reply of just “Hi” reaches staff. Check mobile and desktop. If assignment before reply cannot be demonstrated, keep general activation off.
- Existing owners are preserved. Assignment requires a single unassigned match in inbox 8102 (contact centre inbox 65514), exact mobile, matching inbound reference, fresh lease and a second ownership check. Ownership can change between the last read and write, so verify after writing. With a missing reference, a generic reply can still need manual routing. No bulk assignment, synthetic inbound messages or automatic retries of uncertain writes.
- Idle polling is every 30 seconds. A missed ten-minute send window goes to manual follow-up. There is a rolling limit of one attempt per number per 24 hours and a maximum of 25 daily attempts in India time. Limits are based on extant lead rows. Deleting a lead also deletes its attempt history. Review assignments and STOP handling before any increase.
- Monitor service errors, queued age, provider acceptance, manual exceptions, ambiguous sends and owner readback. On unexpected traffic, missed STOP or disputed assignment switch the database mode off immediately, disable outbound mode on the worker and retain inbound opt-out processing. Check in-flight messages with MSG91. Confirm customer enquiries still save and leave recovery to staff. Never backfill.
