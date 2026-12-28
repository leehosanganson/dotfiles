---
name: compliance-checklist
description: >-
  Check a website, app or service against a 20-point compliance checklist:
  legal pages, cookies and consent, data collection and deletion, third-party
  SDKs, honest design and claims, accessibility, children's data, email
  unsubscribe, and font and image licences. Gives each point a status with
  evidence and turns the gaps into ordered tasks. Use before a public launch,
  before taking payments or collecting personal data, or when the user asks
  whether a product is compliant. Don't use for a security review, for a
  full accessibility audit, or as legal advice.
---

## When

Use before a product goes public, starts to take money, starts to collect personal data, or adds tracking, email or third-party SDKs. Also use to repeat an earlier check. Do not use to find security faults or to answer one narrow legal question.

## Strict

- This is an engineering check, not legal advice. Say so in the report, and name the points that need a lawyer.
- Check all 20 points. Give each one a status: `done`, `gap`, `not needed`, or `owner must decide`. Never leave a point out.
- Every `done` and every `gap` cites evidence: a file, a page, a setting, or a command and its output. If nothing was found, write "not found" and where you looked.
- `not needed` needs a reason and the event that would change it, for example "no payments; check again before the first paid plan".
- Judge what the product does, not what its documents say. A privacy policy that does not match the code is a gap.
- Do not invent company details, legal text, reviews, or numbers. Do not publish legal pages without the owner's approval.
- Do not add things that the product does not need. A cookie popup on a site with only necessary cookies is noise, not compliance.
- Read-only by default. Fix gaps only when the user asks for it.

## Steps

1. **Describe the product.** Who runs it, who uses it, in which countries, whether it takes money, sends email, or is made for children. For self-hosted software, separate what the project's publisher does from what each operator does with their own copy.
2. **List the data.** From the code: what is collected, why, where it is stored, for how long, who receives it, and how it is deleted. List every cookie, browser storage key, third-party script, SDK, and outside request.
3. **Check the 20 points** with [the checklist](references/checklist.md). Look at the running product where a point is about what people see.
4. **Order the gaps.** First gaps where people's data or rights are at risk now, then gaps that stop people from using the product, then wrong claims and licences, then missing pages. Points that are not needed yet go last, with their trigger.
5. **Make tasks when asked.** Group related gaps into a few tasks in the project's own tracker, each with a clear end. Do not make one task for each point. Keep private details out of a public tracker.

## Asks You?

Yes, for facts that only the owner knows: the legal name and contact address, the countries served, whether money or children are involved, and the refund terms. Ask them together, and go on with the points that do not depend on them.

## Output

A table with 20 rows: number, point, status, evidence or reason, next step. Below it: the ordered gaps, the questions for the owner, the points that need a lawyer, and what was not checked.

## Best Size

One product. Check a marketing site and the app behind it separately when they collect different data.

## Speed

Start with the data list: it decides about half of the points. Use existing accessibility tests and dependency lists before making new ones.

## Edge

- **Self-hosted or open-source software:** the publisher usually does not hold the users' data, and the operator does. Check that the product gives the operator what they need: a true statement of what is stored and sent, and a way to export and delete it.
- **No running product:** check the code and mark the points about what people see as not checked.
- **Rules differ by country:** name the strictest rule that applies to the countries served, check its current text at an official source, and leave the final call to a lawyer.
