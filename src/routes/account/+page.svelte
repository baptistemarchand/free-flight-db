<script lang="ts">
  import { enhance } from '$app/forms';
  import type { SubmitFunction } from '@sveltejs/kit';
  import type { PageProps } from './$types';
  import { formatDistance, formatDuration, formatEpochDate } from '$lib/format';

  let { data, form }: PageProps = $props();
  const account = $derived(data.account);

  /** Native confirmation before a destructive form posts. */
  function confirmSubmit(text: string) {
    return (e: SubmitEvent) => {
      if (!confirm(text)) e.preventDefault();
    };
  }

  /** The same for a form with `use:enhance`, where the check must run inside enhance. */
  function confirmEnhance(text: string): SubmitFunction {
    return ({ cancel }) => {
      if (!confirm(text)) cancel();
    };
  }

  /** Flights deleted so far while "delete all" runs its rounds, null otherwise. */
  let deletingAll: number | null = $state(null);
  /** The total once the rounds are over. */
  let deletedAll: number | null = $state(null);

  /** "Delete all" deletes a batch per request: post again, without asking again, while more remain. */
  function deleteAll(count: number): SubmitFunction {
    return ({ cancel }) => {
      if (deletingAll === null) {
        if (!confirm(`Delete all ${count} flights of this account? This can't be undone.`)) return cancel();
        deletingAll = 0;
        deletedAll = null;
      }
      return async ({ result, update, formElement }) => {
        if (result.type === 'success' && deletingAll !== null) {
          deletingAll += Number(result.data?.deletedAll ?? 0);
          if (result.data?.more) return formElement.requestSubmit();
        }
        deletedAll = deletingAll;
        deletingAll = null;
        await update();
      };
    };
  }
</script>

<svelte:head>
  <title>Account - Free Flight Database</title>
  <meta name="robots" content="noindex" />
</svelte:head>

{#snippet field(label: string, name: string, type: string, autocomplete: AutoFill, value = '')}
  <label class="block">
    <span class="mb-1 block text-sm text-gray-700">{label}</span>
    <input
      class="w-full rounded-lg border border-gray-300 bg-white px-3 py-2"
      {type}
      {name}
      {autocomplete}
      {value}
      minlength={autocomplete === 'new-password' ? 10 : undefined}
      maxlength={type === 'password' ? 200 : undefined}
      required
    />
  </label>
{/snippet}

{#snippet errors()}
  {#if form?.error}<p class="my-3 text-sm text-red-600" role="alert">{form.error}</p>{/if}
{/snippet}

{#if !account}
  <h1 class="mb-4">Account</h1>
  <div class="max-w-prose space-y-4 leading-relaxed text-gray-700">
    <p>
      An account is optional. It lists the flights you upload while signed in, and lets you delete them or fix their
      glider. Nobody else can see which account uploaded a flight, and anonymous flights stay anonymous.
    </p>
    <p>
      Flights uploaded before you had an account, or while signed out, can't be added to it. To remove one of those,
      <a class="text-blue-600 hover:underline" href="/privacy#removal">write to us</a>.
    </p>
  </div>

  <h2 class="mt-8 mb-3 text-xl font-semibold">Sign in</h2>
  <form method="POST" action="?/login" class="max-w-sm space-y-4" use:enhance>
    {@render field('Email', 'email', 'email', 'username', form && 'email' in form ? String(form.email) : '')}
    {@render field('Password', 'password', 'password', 'current-password')}
    {@render errors()}
    <div class="flex flex-wrap items-center gap-4">
      <button class="rounded-lg bg-blue-600 px-5 py-2 text-white">Sign in</button>
      <a class="text-sm text-blue-600 hover:underline" href="/account/link?reset">Forgot your password?</a>
    </div>
  </form>
  <p class="mt-6">
    No account yet? <a class="text-blue-600 hover:underline" href="/account/link">Create one</a>
  </p>
{:else}
  <h1 class="mb-1">Your account</h1>
  <p class="mb-6 text-sm text-gray-500">
    {account.email ? `${account.email}, created` : 'Created'} on {formatEpochDate(account.createdAt)}
  </p>
  {@render errors()}
  {#if form?.passwordChanged}<p class="my-3 text-sm text-gray-700" role="status">
      Password changed. Other browsers were signed out.
    </p>{/if}
  {#if form?.emailSentTo}<p class="my-3 text-sm text-gray-700" role="status">
      We sent a link to {form.emailSentTo}. Open it in this browser within an hour.
    </p>{/if}
  {#if form?.deleted}<p class="my-3 text-sm text-gray-700" role="status">
      {form.deleted} flight{form.deleted > 1 ? 's' : ''} deleted.
    </p>{/if}
  {#if deletingAll !== null}
    <p class="my-3 text-sm text-gray-700" role="status">Deleting… {deletingAll} so far.</p>
  {:else if deletedAll !== null}
    <p class="my-3 text-sm text-gray-700" role="status">{deletedAll} flight{deletedAll === 1 ? '' : 's'} deleted.</p>
  {:else if form?.deletedAll != null}
    <!-- Without JavaScript: one batch per press. -->
    <p class="my-3 text-sm text-gray-700" role="status">
      {form.deletedAll} flights deleted.{#if form.more}
        Some remain: press "Delete all my flights" again.{/if}
    </p>
  {/if}

  <h2 class="mt-8 mb-3 text-xl font-semibold">Your flights ({account.flights.length})</h2>
  {#if account.flights.length === 0}
    <p class="text-gray-600">
      None yet. Flights you <a class="text-blue-600 hover:underline" href="/upload">upload</a> while signed in show up here.
    </p>
  {:else}
    <p class="mb-3 max-w-prose text-sm text-gray-600">
      Deleting a flight removes it from the site and the API at once. It won't be in the next zip of all flights; zips
      already published keep it until they are replaced.
    </p>
    <div class="overflow-x-auto">
      <table
        class="flight-table w-full rounded-lg border border-gray-200 [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap"
      >
        <thead class="bg-gray-50 text-sm">
          <tr class="[&_th]:border-b [&_th]:border-gray-200 [&_th]:p-2 [&_th]:text-left">
            <th>Date</th>
            <th>Pilot</th>
            <th>Glider</th>
            <th class="text-right!">Duration</th>
            <th class="text-right!">Distance</th>
            <th></th>
            <th></th>
          </tr>
        </thead>
        <tbody class="[&_td]:border-b [&_td]:border-gray-100 [&_td]:p-2">
          {#each account.flights as f (f.id)}
            <tr class="hover:bg-blue-50">
              <td class="date"><a class="hover:underline" href={`/flight/${f.id}`}>{f.flight_date}</a></td>
              <td class="pilot whitespace-normal!">{f.pilot_name ?? '—'}</td>
              <td class="glider whitespace-normal!">
                {f.glider_model ? `${f.glider_brand} ${f.glider_model}` : (f.glider_type ?? '—')}
              </td>
              <td class="duration text-right">{formatDuration(f.duration_s)}</td>
              <td class="distance text-right">{formatDistance(f.distance_xcontest)}</td>
              <td class="status text-sm text-gray-500">
                {#if f.processed_at == null}Processing{:else if f.suspicious != null}Suspicious{/if}
              </td>
              <td class="delete text-right">
                <form
                  method="POST"
                  action="?/deleteFlight"
                  use:enhance={confirmEnhance(`Delete the flight of ${f.flight_date}? This can't be undone.`)}
                >
                  <input type="hidden" name="id" value={f.id} />
                  <button class="text-sm text-red-600 hover:underline">Delete</button>
                </form>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <form method="POST" action="?/deleteAllFlights" class="mt-4" use:enhance={deleteAll(account.flights.length)}>
      <button
        class="rounded-lg border border-red-300 bg-white px-4 py-1.5 text-sm text-red-700 disabled:opacity-50"
        disabled={deletingAll !== null}>Delete all my flights</button
      >
    </form>
  {/if}

  <h2 class="mt-10 mb-3 text-xl font-semibold">Password</h2>
  <form method="POST" action="?/changePassword" class="max-w-sm space-y-4" use:enhance>
    {@render field('Current password', 'current', 'password', 'current-password')}
    {@render field('New password, at least 10 characters', 'password', 'password', 'new-password')}
    <button class="rounded-lg border border-gray-300 bg-white px-4 py-1.5 text-sm">Change the password</button>
  </form>

  <h2 class="mt-10 mb-3 text-xl font-semibold">Email</h2>
  <p class="mb-3 max-w-prose text-sm text-gray-600">We'll send a link to the new address to confirm it.</p>
  <form method="POST" action="?/changeEmail" class="max-w-sm space-y-4" use:enhance>
    {@render field('New email', 'email', 'email', 'email')}
    {@render field('Current password', 'current', 'password', 'current-password')}
    <button class="rounded-lg border border-gray-300 bg-white px-4 py-1.5 text-sm">Change the email</button>
  </form>

  <h2 class="mt-10 mb-3 text-xl font-semibold">Sign out</h2>
  <form method="POST" action="?/logout">
    <button class="rounded-lg border border-gray-300 bg-white px-4 py-1.5 text-sm">Sign out</button>
  </form>

  <h2 class="mt-10 mb-3 text-xl font-semibold">Delete the account</h2>
  <p class="mb-3 max-w-prose text-sm text-gray-600">
    This deletes the account, its email address and its password. Its flights stay online, linked to no account: delete
    them first if you want them gone.
  </p>
  <form
    method="POST"
    action="?/deleteAccount"
    onsubmit={confirmSubmit("Delete this account? Its flights stay online and can't be managed any more.")}
  >
    <button class="rounded-lg border border-red-300 bg-white px-4 py-1.5 text-sm text-red-700"
      >Delete the account</button
    >
  </form>
{/if}

<style>
  @media (width < 40rem) {
    thead {
      display: none !important;
    }
    tbody tr {
      grid-template-areas:
        'date duration distance'
        'pilot status status'
        'glider glider delete';
    }
    .date {
      grid-area: date;
    }
    .pilot {
      grid-area: pilot;
    }
    .glider {
      grid-area: glider;
    }
    .duration {
      grid-area: duration;
    }
    .distance {
      grid-area: distance;
    }
    .status {
      grid-area: status;
      text-align: right;
    }
    .delete {
      grid-area: delete;
    }
  }
</style>
