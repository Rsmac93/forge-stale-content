import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Stack, Inline, Heading, Text, Button, Select, Lozenge, Link,
  Spinner, SectionMessage, DynamicTable
} from '@forge/react';
import { requestConfluence } from '@forge/bridge';

// Every request goes out as the signed-in user, not as the app. That means the
// report can only ever contain pages this person is already allowed to read —
// a permissions bug here cannot leak anything they could not already open.

const AGE_OPTIONS = [
  // "Any age" is not only for testing — on a tidy site it is the fastest way
  // to see what the oldest pages are, whatever the calendar says.
  { label: 'Any age (oldest first)', value: '0' },
  { label: 'Older than 1 month', value: '1' },
  { label: 'Older than 3 months', value: '3' },
  { label: 'Older than 6 months', value: '6' },
  { label: 'Older than 1 year', value: '12' },
  { label: 'Older than 2 years', value: '24' }
];

// Confluence caps a search page at 100, and paging every result of a large
// site would take a long time and tell the reader nothing extra. Stop at a
// readable number and say so plainly rather than silently truncating.
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

// Large sites have hundreds of spaces. 250 is the API's ceiling per request, so
// the picker has to follow the cursor to stay complete.
const MAX_SPACE_PAGES = 20;

// Space keys are alphanumeric plus a few separators. The value comes from the
// API's own list rather than typed input, but it is still interpolated into a
// query language, so it gets checked before it goes anywhere near the CQL.
const isSafeSpaceKey = (k) => /^[A-Za-z0-9._~-]+$/.test(k);

const cutoffDate = (months) => {
  const d = new Date();
  d.setMonth(d.getMonth() - Number(months));
  return d.toISOString().slice(0, 10);   // CQL wants yyyy-MM-dd
};

const daysSince = (iso) =>
  Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);

// The label has to agree with the colour below, or a page can read "24 months"
// while wearing the badge that means "over a year old". Both switch to years at
// 365 days.
const formatAge = (days) => {
  if (days <= 0) return 'today';
  if (days === 1) return '1 day';
  if (days < 60) return `${days} days`;
  if (days < 365) return `${Math.round(days / 30)} months`;
  const years = Math.round(days / 36.5) / 10;   // one decimal, no more
  const label = years % 1 === 0 ? String(years) : years.toFixed(1);
  return `${label} year${years === 1 ? '' : 's'}`;
};

// Colour is doing real work here: it is how you spot the worst rot without
// reading every row.
const ageTone = (days) => {
  if (days >= 730) return 'removed';
  if (days >= 365) return 'moved';
  return 'default';
};

const App = () => {
  const [spaces, setSpaces] = useState([]);
  const [space, setSpace] = useState(null);
  const [months, setMonths] = useState('6');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [pages, setPages] = useState(null);
  const [scanned, setScanned] = useState(0);
  // Where the next batch would start, or null when there is nothing left. This
  // doubles as the "there is more" flag, so the two can never disagree.
  const [nextUrl, setNextUrl] = useState(null);
  // Confluence tells us how many pages matched in total, not just how many we
  // fetched. "1,000 of 8,432" is a far more useful answer than "more than 1,000".
  const [total, setTotal] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => { loadSpaces(); }, []);

  async function loadSpaces() {
    try {
      // A site can easily have more spaces than one page of results. Follow the
      // cursor rather than showing a picker that quietly omits the rest.
      let url = '/wiki/api/v2/spaces?limit=250&sort=name';
      const all = [];

      for (let i = 0; i < MAX_SPACE_PAGES; i++) {
        const res = await requestConfluence(url);
        if (!res.ok) throw new Error(`Could not load spaces (${res.status})`);
        const data = await res.json();
        all.push(...(data.results || []));

        const next = data._links?.next;
        if (!next) break;
        url = next.startsWith('/wiki') ? next : `/wiki${next}`;
      }

      setSpaces(all.map(s => ({ label: s.name, value: s.key })));
    } catch (err) {
      setError(err.message);
    }
  }

  // The paged content/search response does not carry a total, so ask the search
  // endpoint separately with limit=1. It is one cheap request and it turns
  // "there are more" into "there are 8,432". Never fatal: a site that will not
  // answer just gets the vaguer wording.
  async function fetchTotal(cql) {
    try {
      const res = await requestConfluence(
        `/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=1`
      );
      if (!res.ok) return null;
      const data = await res.json();
      return typeof data.totalSize === 'number' ? data.totalSize : null;
    } catch {
      return null;
    }
  }

  // One batch is MAX_PAGES round-trips. Returning the next cursor rather than a
  // boolean lets "Load more" pick up exactly where this left off.
  async function fetchBatch(startUrl) {
    const found = [];
    let url = startUrl;
    let base = '';
    let next = null;
    let matched = null;

    for (let i = 0; i < MAX_PAGES; i++) {
      const res = await requestConfluence(url);
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Search failed (${res.status}). ${body.slice(0, 160)}`);
      }
      const data = await res.json();
      base = data._links?.base || base;
      if (matched === null && typeof data.totalSize === 'number') matched = data.totalSize;

      for (const p of data.results || []) {
        const when = p.version?.when;
        if (!when) continue;
        found.push({
          id: p.id,
          title: p.title,
          spaceName: p.space?.name || p.space?.key || '—',
          when,
          days: daysSince(when),
          by: p.version?.by?.displayName || 'Unknown',
          url: p._links?.webui ? `${base}${p._links.webui}` : null
        });
      }

      // Ten sequential round-trips is a long time to stare at a spinner. Show
      // the count climbing so a big scan looks busy rather than broken.
      setScanned(s => s + (data.results || []).length);

      const n = data._links?.next;
      if (!n) { next = null; break; }
      next = n.startsWith('/wiki') ? n : `/wiki${n}`;
      url = next;
    }

    return { found, next, matched };
  }

  async function scan() {
    setLoading(true);
    setError(null);
    setPages(null);
    setScanned(0);
    setNextUrl(null);
    setTotal(null);

    try {
      const clauses = ['type = page'];
      if (Number(months) > 0) clauses.push(`lastmodified <= "${cutoffDate(months)}"`);
      if (space) {
        if (!isSafeSpaceKey(space)) throw new Error(`Unexpected space key: ${space}`);
        clauses.push(`space = "${space}"`);
      }
      // Sorting oldest-first is what makes the cap tolerable: the pages held back
      // are the freshest ones, which are the ones nobody wants anyway.
      const cql = `${clauses.join(' AND ')} ORDER BY lastmodified ASC`;

      const startUrl = `/wiki/rest/api/content/search?cql=${encodeURIComponent(cql)}` +
                       `&limit=${PAGE_SIZE}&expand=version,space`;

      const [{ found, next, matched }, counted] =
        await Promise.all([fetchBatch(startUrl), fetchTotal(cql)]);
      setPages(found);
      setNextUrl(next);
      setTotal(counted ?? matched);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  // The cap exists so nobody waits a minute by accident. Going deeper should be
  // a choice the reader makes, not a delay imposed on everyone.
  async function loadMore() {
    if (!nextUrl) return;
    setLoadingMore(true);
    setError(null);
    try {
      const { found, next, matched } = await fetchBatch(nextUrl);
      setPages(prev => [...(prev || []), ...found]);
      setNextUrl(next);
      if (matched !== null) setTotal(matched);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingMore(false);
    }
  }

  const head = {
    cells: [
      { key: 'title', content: 'Page', isSortable: true },
      { key: 'space', content: 'Space', isSortable: true },
      { key: 'age', content: 'Untouched for', isSortable: true },
      { key: 'by', content: 'Last edited by' }
    ]
  };

  const rows = (pages || []).map(p => ({
    key: p.id,
    cells: [
      { key: 'title', content: p.url
          ? <Link href={p.url} openNewTab>{p.title}</Link>
          : <Text>{p.title}</Text> },
      { key: 'space', content: <Text>{p.spaceName}</Text> },
      { key: 'age', content: <Lozenge appearance={ageTone(p.days)}>{formatAge(p.days)}</Lozenge> },
      { key: 'by', content: <Text>{p.by}</Text> }
    ]
  }));

  const oldest = pages && pages.length ? pages[0] : null;
  // nextUrl is the single source of truth for "there is more" — derived, so the
  // count and the button can never tell the reader different things.
  const more = Boolean(nextUrl);
  const remaining = total !== null && pages ? Math.max(total - pages.length, 0) : null;
  // Offering to "Load 1,000 more" when three are left is a small lie. Promise
  // only what is actually there, and stay vague when the count is unknown.
  const batchSize = PAGE_SIZE * MAX_PAGES;
  const nextBatch = remaining !== null ? Math.min(remaining, batchSize) : null;
  const num = (n) => n.toLocaleString();

  return (
    <Box padding="space.200">
      <Stack space="space.300">
        <Stack space="space.050">
          <Heading as="h1">Stale content</Heading>
          <Text>
            Documentation nobody has touched in a while. Start with the oldest —
            it is the most likely to be quietly wrong.
          </Text>
        </Stack>

        <Inline space="space.200" alignBlock="end">
          <Box>
            <Text weight="bold">Space</Text>
            <Select
              options={[{ label: 'All spaces', value: '' }, ...spaces]}
              placeholder="All spaces"
              onChange={(o) => setSpace(o?.value || null)}
            />
          </Box>
          <Box>
            <Text weight="bold">Age</Text>
            <Select
              options={AGE_OPTIONS}
              defaultValue={AGE_OPTIONS.find(o => o.value === '6')}
              onChange={(o) => setMonths(o?.value ?? '6')}
            />
          </Box>
          <Button appearance="primary" onClick={scan} isDisabled={loading}>
            {loading ? 'Scanning…' : 'Find stale pages'}
          </Button>
        </Inline>

        {error && (
          <SectionMessage appearance="error" title="That didn't work">
            <Text>{error}</Text>
          </SectionMessage>
        )}

        {loading && (
          <Inline space="space.100" alignBlock="center">
            <Spinner />
            <Text>
              {scanned > 0
                ? `Checked ${scanned} pages…`
                : 'Searching…'}
            </Text>
          </Inline>
        )}

        {pages && !loading && (
          <Stack space="space.200">
            {pages.length === 0 ? (
              <SectionMessage appearance="success" title="Nothing found">
                <Text>
                  {Number(months) > 0
                    ? 'No pages are older than your threshold. Enviable.'
                    : 'No pages here at all — try a different space.'}
                </Text>
              </SectionMessage>
            ) : (
              <Stack space="space.100">
                <Text weight="bold">
                  {!more
                    ? `${num(pages.length)} stale page${pages.length === 1 ? '' : 's'}`
                    : total !== null
                      ? `Showing the ${num(pages.length)} oldest of ${num(total)} stale pages`
                      : `Showing the ${num(pages.length)} oldest stale pages`}
                  {oldest ? ` · oldest untouched for ${formatAge(oldest.days)}` : ''}
                </Text>
                {more && (
                  <SectionMessage appearance="information" title="Showing the oldest results first">
                    <Text>
                      {remaining !== null
                        ? `${num(remaining)} more page${remaining === 1 ? '' : 's'} match. Load them, or narrow by space or age.`
                        : 'More pages match. Load them, or narrow by space or age.'}
                    </Text>
                  </SectionMessage>
                )}
                {more && (
                  <Inline space="space.100" alignBlock="center">
                    <Button onClick={loadMore} isDisabled={loadingMore}>
                      {loadingMore
                        ? 'Loading…'
                        : nextBatch !== null
                          ? `Load ${num(nextBatch)} more`
                          : 'Load more'}
                    </Button>
                    {loadingMore && <Spinner />}
                  </Inline>
                )}
                <DynamicTable head={head} rows={rows} rowsPerPage={25} />
              </Stack>
            )}
          </Stack>
        )}
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
