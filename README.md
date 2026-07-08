# @opponens/sdk

Submit AI-generated recommendations for independent review and receive sealed,
verifiable Review Objects.

[Opponens](https://opponens.com) is the independent review layer for machine
intelligence: it decomposes an AI's advice into claims, investigates each one
against real data, and reports what it found — supported, contradicted, mixed,
or unreviewable — without ever making the decision for you.

## Install

```sh
npm install @opponens/sdk
```

## Five lines

```ts
import { Opponens } from '@opponens/sdk';

const opponens = new Opponens({ apiKey: process.env.OPPONENS_API_KEY! });
const { reviewId } = await opponens.submitReview({
  content: sidekickSuggestion,
  source: 'shopify.sidekick',
});
const review = await opponens.waitForCompletion(reviewId);
const sealed = await opponens.getReviewObject(reviewId); // throws if tampered
```

## The seal is verifiable

Every Review Object is sealed with a canonical-JSON `sha256`. `getReviewObject`
recomputes that hash locally and throws `seal_mismatch` if the body doesn't
reproduce it — you never have to trust the transport, or us, about what the
review said.

```ts
const sealed = await opponens.getReviewObject(reviewId);
sealed.verified; // true — or the call threw
sealed.body.claims; // claim statuses: supported | contradicted | mixed | unreviewable
sealed.body.unknowns; // what could NOT be verified, and why it matters
```

## API keys

Mint keys in the Opponens app (Settings → API keys). Each key acts as its own
agent identity: reviews submitted through it are attributed to the key's name
in the audit trail. Keys are shown once, stored hashed, revocable instantly.

## Verdict-free by design

Review Objects never contain `approved` / `rejected` — the schema cannot
express a verdict. Opponens reports what it found; the decision remains yours
(or your governance layer's).

## License

MIT
