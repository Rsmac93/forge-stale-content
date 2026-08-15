# Stale content

A Confluence app that finds documentation nobody has touched in a long time.

Pick a space and an age, get a sorted list of the oldest pages with who last
edited them. Start at the top — the oldest page is the most likely to be
quietly wrong and still being read.

## Why this exists

It is a **first shipped product**, deliberately small. Its job is to teach the
part that building can't: registering, deploying, listing, pricing, support,
and finding out what real users do with it. Assume it earns little. Finish it
anyway — that is the point.

## What it does

- Lists pages older than 3 / 6 / 12 / 24 months, oldest first
- Filters to one space or scans all of them
- Shows how long each page has gone untouched, colour-coded
- Names the last editor, so there is someone to ask
- Links straight to each page

## Run it

You need a free Atlassian developer site: https://developer.atlassian.com/console

```bash
cd ~/stale-content
npm install

npx forge login       # asks for your email + an API token
npx forge register    # writes a real app id into manifest.yml
npx forge deploy
npx forge install     # choose Confluence, paste your site URL
```

Then open Confluence → **Apps** → **Stale content**.

The very first `forge` command asks whether you consent to CLI analytics.
That prompt needs a real terminal — it cannot run from a script.

While changing the code:

```bash
npx forge tunnel      # live reload against your site
npx forge deploy      # ship it for real
```

## How it works

The whole app is one file: `src/frontend/index.jsx`. There is no backend
function and no stored data.

Requests go out through `requestConfluence` from `@forge/bridge`, which calls
**as the signed-in user**. So the report can only ever contain pages that
person could already open. A permissions mistake here cannot leak anything.

It searches with CQL:

```
type = page AND space = "KEY" AND lastmodified <= "2025-02-15" ORDER BY lastmodified ASC
```

and pages through `/wiki/rest/api/content/search`, stopping at 1,000 results
(10 pages of 100). Past that it says it truncated rather than pretending the
list is complete.

## What is verified, and what is not

**Verified here:** dependencies install cleanly; every UI Kit component used
exists in `@forge/react` 12.1.1; every prop used is real — `Lozenge`
appearance values, `Link openNewTab`, `Text weight`, `Inline alignBlock`,
`Stack space`, `Box padding`, `Heading as`, `Select options/defaultValue`,
`DynamicTable head/rows/rowsPerPage`. The manifest matches Atlassian's current
full-page/global-page documentation.

**Not verified:** this has never run against a real Confluence site. Unproven
until you deploy:

- the CQL query and whether `lastmodified` behaves as expected
- the shape of the search response — `version.when`, `version.by.displayName`,
  `space.name`, `_links.webui`, `_links.base`, `_links.next`
- the `/wiki/api/v2/spaces` response shape
- whether the three scopes are exactly right

`forge deploy` fails loudly with the scope it wants if they are wrong. Add what
it asks for and deploy again.

`forge lint` could not be run here — it needs an interactive terminal.

## If you list it on the Marketplace

Free to install is the right call for a first app. The goal is installs and
feedback, not revenue. Forge takes **0% revenue share up to $1M lifetime**, so
charging later costs you nothing in fees.

## Ideas for v2, once people use it

Only build these if someone asks:

- Mark a page reviewed, with an owner and a next-review date
- A scheduled job that nags owners about overdue reviews
- A per-space badge showing what share of pages are stale
- Ignore lists for archives and templates
