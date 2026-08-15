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

const cutoffDate = (months) => {
  const d = new Date();
  d.setMonth(d.getMonth() - Number(months));
  return d.toISOString().slice(0, 10);   // CQL wants yyyy-MM-dd
};

const daysSince = (iso) =>
  Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);

const formatAge = (days) => {
  if (days >= 730) return `${(days / 365).toFixed(1)} years`;
  if (days >= 60) return `${Math.round(days / 30)} months`;
  return `${days} days`;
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
  const [truncated, setTruncated] = useState(false);

  useEffect(() => { loadSpaces(); }, []);

  async function loadSpaces() {
    try {
      const res = await requestConfluence('/wiki/api/v2/spaces?limit=250&sort=name');
      if (!res.ok) throw new Error(`Could not load spaces (${res.status})`);
      const data = await res.json();
      setSpaces((data.results || []).map(s => ({ label: s.name, value: s.key })));
    } catch (err) {
      setError(err.message);
    }
  }

  async function scan() {
    setLoading(true);
    setError(null);
    setPages(null);
    setTruncated(false);

    try {
      const clauses = ['type = page'];
      if (Number(months) > 0) clauses.push(`lastmodified <= "${cutoffDate(months)}"`);
      if (space) clauses.push(`space = "${space}"`);
      const cql = `${clauses.join(' AND ')} ORDER BY lastmodified ASC`;

      let url = `/wiki/rest/api/content/search?cql=${encodeURIComponent(cql)}` +
                `&limit=${PAGE_SIZE}&expand=version,space`;
      const found = [];
      let base = '';

      for (let i = 0; i < MAX_PAGES; i++) {
        const res = await requestConfluence(url);
        if (!res.ok) {
          const body = await res.text();
          throw new Error(`Search failed (${res.status}). ${body.slice(0, 160)}`);
        }
        const data = await res.json();
        base = data._links?.base || base;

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

        const next = data._links?.next;
        if (!next) break;
        url = `/wiki${next}`;
        if (i === MAX_PAGES - 1) setTruncated(true);
      }

      setPages(found);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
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

        {loading && <Inline space="space.100"><Spinner /><Text>Reading your spaces…</Text></Inline>}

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
                  {pages.length}{truncated ? '+' : ''} stale page{pages.length === 1 ? '' : 's'}
                  {oldest ? ` · oldest untouched for ${formatAge(oldest.days)}` : ''}
                </Text>
                {truncated && (
                  <SectionMessage appearance="warning" title="Showing the oldest results only">
                    <Text>
                      There are more than {PAGE_SIZE * MAX_PAGES} matching pages. These are the
                      oldest. Narrow by space, or raise the age, to see the rest.
                    </Text>
                  </SectionMessage>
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
