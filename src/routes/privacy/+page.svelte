<script lang="ts">
  import type { Snippet } from 'svelte';

  const CONTACT = 'privacy@free-flight-db.org';
</script>

{#snippet title(text: string, id?: string)}
  <h2 {id} class="mt-8 mb-4 text-xl font-semibold">{text}</h2>
{/snippet}

{#snippet link(href: string, text: string)}
  <a class="text-blue-600 hover:underline" {href}>{text}</a>
{/snippet}

{#snippet p(content: Snippet)}
  <p class="my-4 max-w-prose leading-relaxed">{@render content()}</p>
{/snippet}

<svelte:head>
  <title>Privacy - Free Flight Database</title>
</svelte:head>

<h1 class="mb-4">Privacy</h1>

{#snippet intro()}
  This site publishes paragliding flights for anyone to use. A flight says where someone was and when, so it is personal
  data, even without a name. This page says what we hold, why, and how to get it removed.
{/snippet}
{@render p(intro)}

{@render title('Who is responsible')}
{#snippet who()}
  Baptiste Marchand runs this site and decides how the data is used. Write to
  {@render link(`mailto:${CONTACT}`, CONTACT)} for anything on this page.
{/snippet}
{@render p(who)}

{@render title('Remove a flight', 'removal')}
{#snippet removal()}
  If you uploaded a flight while signed in, you can delete it yourself from {@render link('/account', 'your account')}.
  Otherwise, email {@render link(`mailto:${CONTACT}?subject=Flight%20removal`, CONTACT)} with the links of the flights. You
  don't have to give a reason. You can also ask us to keep a flight and remove only the name.
{/snippet}
{@render p(removal)}
<ul class="my-4 max-w-prose list-disc pl-5 leading-relaxed">
  <li>We answer within one month. It's free.</li>
  <li>
    An anonymous flight uploaded without an account carries nothing that links it to you, so we can't search for all
    your flights. Send the links, or the date and takeoff of each flight. We may ask for something that shows the flight
    is yours, such as your own copy of the file.
  </li>
  <li>
    The flight is deleted from the site, its log entries and the API. When we remove it, we also replace the zip of all
    flights; when you delete it from your account, it is left out of the next zip. Database backups keep its metadata
    for up to 30 more days.
  </li>
  <li>We can't take back copies that other people have already downloaded.</li>
</ul>

{@render title('What we hold')}
<ul class="my-4 max-w-prose list-disc pl-5 leading-relaxed">
  <li>
    <strong>Flights, public.</strong> The IGC file (GPS track, date and time, glider and instrument models) and what we compute
    from it: takeoff and landing, the 1 km squares the track crosses, duration, altitude, scores and upload day.
  </li>
  <li>
    <strong>Pilot names, public only if you ask.</strong> Flights are anonymized unless the uploader ticks the box to
    publish the name. Then the file is published as it is, with everything the instrument wrote in it. {@render link(
      '/faq',
      'See what anonymizing removes',
    )}. It doesn't hide the track, which can be enough to recognize a pilot.
  </li>
  <li>
    <strong>Upload time.</strong> Flight pages, the API and the zip show only the day. A log of recent uploads and reports
    shows the exact time, which can reveal that several anonymous flights were uploaded together. It also lists deletions
    from accounts, without saying which flights or which account.
  </li>
  <li>
    <strong>Accounts, if you create one.</strong> Your email address, your password in a scrambled form (a hash) that we can't
    read back, the day the account was created, and which flights you uploaded while signed in. The address links you to those
    flights, even the anonymous ones, but only we can make that link: it is never published. We write to it only to confirm
    it, to let you choose a password, or to tell you that it was changed.
  </li>
  <li>
    <strong>Visits.</strong> There are no ads or analytics. If you sign in, a cookie keeps you signed in: the account can't
    work without it, so we don't ask for consent. Our host receives your IP address and browser details to deliver the pages
    and block attacks. We don't store them with the flights. When someone signs in or asks for a link by email, we keep a
    hash of the IP address and of the email address, to limit repeated attempts. It expires within an hour, and is deleted
    at the next attempt by anyone.
  </li>
</ul>

{@render title('Where the flights come from')}
{#snippet source()}
  From pilots. Some upload them here, others gave us their files and we imported them in bulk, without names. If someone
  uploaded your flight without your agreement, {@render link('#removal', 'ask for its removal')}.
{/snippet}
{@render p(source)}

{@render title('Why we are allowed to')}
<ul class="my-4 max-w-prose list-disc pl-5 leading-relaxed">
  <li>
    <strong>Names: consent</strong> (GDPR article 6.1.a). You can withdraw it at any time, and we remove the name. This doesn't
    affect what was done before.
  </li>
  <li>
    <strong>Tracks and visits: legitimate interest</strong> (article 6.1.f): offering an open dataset for research and the
    sport, and running a secure site. You can object at any time, and we then remove the flight.
  </li>
  <li>
    <strong>Accounts: the service you asked for</strong> (article 6.1.b). You can delete your account at any time.
  </li>
</ul>
{#snippet cc0()}
  Uploading under CC0 gives up copyright. It doesn't give up any of your privacy rights.
{/snippet}
{@render p(cc0)}

{@render title('Who receives the data')}
<ul class="my-4 max-w-prose list-disc pl-5 leading-relaxed">
  <li>
    <strong>Everyone, anywhere in the world.</strong> Flights are public and can be downloaded in bulk. Whoever reuses them
    is responsible for following data protection law themselves.
  </li>
  <li>
    <strong>Cloudflare</strong> (United States) hosts the site, the files and the database, and sends the emails of
    accounts. Transfers outside the European Union rely on the EU-U.S. Data Privacy Framework and standard contractual
    clauses. {@render link('https://www.cloudflare.com/privacypolicy/', 'Privacy policy')}.
  </li>
  <li>
    <strong>OpenStreetMap Foundation</strong> (United Kingdom) provides the map on flight pages, and on the browse page
    once you open its area search. Your browser loads it from their servers, so they receive your IP address and the
    area shown. Those servers are spread around the world. {@render link(
      'https://osmfoundation.org/wiki/Privacy_Policy',
      'Privacy policy',
    )}.
  </li>
</ul>

{@render title('How long')}
{#snippet howLong()}
  Flights stay for as long as the site exists, because a research dataset is useful over the long term, or until you ask
  for their removal. An account stays until you delete it, and a sign-in lasts a year. Deleting an account erases its
  email address and leaves its flights online, linked to no account. Database backups keep the address for up to 30 more
  days.
{/snippet}
{@render p(howLong)}

{@render title('Your rights')}
{#snippet rights()}
  You can ask to see your data, get a copy, correct it, delete it, limit its use, or object to it. Write to
  {@render link(`mailto:${CONTACT}`, CONTACT)}. If you are not happy with our answer, you can complain to your data
  protection authority, in France the {@render link('https://www.cnil.fr/en', 'CNIL')}.
{/snippet}
{@render p(rights)}

{#snippet auto()}
  We don't make automated decisions about people. You are never required to upload a flight.
{/snippet}
{@render p(auto)}

<p class="mt-8 text-sm text-gray-500">Last updated on 2026-12-22.</p>
