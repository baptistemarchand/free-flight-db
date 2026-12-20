<script lang="ts">
  import { onMount } from 'svelte';
  import { enhance } from '$app/forms';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { invalidateAll } from '$app/navigation';
  import type { PageProps } from './$types';
  import { formatDistance, formatDuration, formatEpochDate } from '$lib/format';
  import { passkeysSupported, registerPasskey, signInWithPasskey } from '$lib/passkey';

  let { data, form }: PageProps = $props();
  const account = $derived(data.account);

  let busy = $state(false);
  let message = $state('');
  let supported = $state(true);
  onMount(() => (supported = passkeysSupported()));

  async function run(task: () => Promise<void>) {
    busy = true;
    message = '';
    try {
      await task();
      await invalidateAll();
    } catch (e) {
      message = (e as Error).message;
    } finally {
      busy = false;
    }
  }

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

{#snippet errors()}
  {#if message}<p class="my-3 text-sm text-red-600" role="alert">{message}</p>{/if}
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
      There is no email or password: you sign in with a <strong>passkey</strong>, which your phone, computer or password
      manager keeps and unlocks with your fingerprint, face or screen lock. We only store its public key.
    </p>
    <ul class="list-disc pl-5">
      <li>Flights uploaded before you had an account, or while signed out, can't be added to it.</li>
      <li>
        If you lose every passkey of your account, the account is lost. Its flights stay online, and you can still
        <a class="text-blue-600 hover:underline" href="/privacy#removal">ask for their removal</a>. Adding a second
        passkey, on another device, avoids that.
      </li>
    </ul>
  </div>

  {#if supported}
    <div class="mt-6 flex flex-wrap gap-3">
      <button
        class="rounded-lg bg-blue-600 px-5 py-2 text-white disabled:opacity-50"
        disabled={busy}
        onclick={() => run(registerPasskey)}>Create an account</button
      >
      <button
        class="rounded-lg border border-gray-300 bg-white px-5 py-2 disabled:opacity-50"
        disabled={busy}
        onclick={() => run(signInWithPasskey)}>Sign in</button
      >
    </div>
  {:else}
    <p class="mt-6 text-sm text-red-600">This browser doesn't support passkeys.</p>
  {/if}
  {@render errors()}
{:else}
  <h1 class="mb-1">Your account</h1>
  <p class="mb-6 text-sm text-gray-500">Created on {formatEpochDate(account.createdAt)}</p>
  {@render errors()}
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
      <table class="w-full rounded-lg border border-gray-200 [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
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
              <td><a href={`/flight/${f.id}`}>{f.flight_date}</a></td>
              <td>{f.pilot_name ?? '—'}</td>
              <td class="whitespace-normal!">
                {f.glider_model ? `${f.glider_brand} ${f.glider_model}` : (f.glider_type ?? '—')}
              </td>
              <td class="text-right">{formatDuration(f.duration_s)}</td>
              <td class="text-right">{formatDistance(f.distance_xcontest)}</td>
              <td class="text-sm text-gray-500">
                {#if f.processed_at == null}Processing{:else if f.suspicious != null}Suspicious{/if}
              </td>
              <td>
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

  <h2 class="mt-10 mb-3 text-xl font-semibold">Passkeys</h2>
  <p class="mb-3 max-w-prose text-sm text-gray-600">
    Add a passkey on each device or password manager you use, so that losing one doesn't lose the account.
  </p>
  <ul class="mb-4 space-y-1">
    {#each account.passkeys as p, i (p.id)}
      <li class="flex items-center gap-3">
        <span>Passkey {i + 1}, added on {formatEpochDate(p.created_at)}</span>
        {#if account.passkeys.length > 1}
          <form
            method="POST"
            action="?/deletePasskey"
            use:enhance={confirmEnhance('Remove this passkey? It will no longer sign in to this account.')}
          >
            <input type="hidden" name="id" value={p.id} />
            <button class="text-sm text-red-600 hover:underline">Remove</button>
          </form>
        {/if}
      </li>
    {/each}
  </ul>
  <button
    class="rounded-lg border border-gray-300 bg-white px-4 py-1.5 text-sm disabled:opacity-50"
    disabled={busy || !supported}
    onclick={() => run(registerPasskey)}>Add a passkey</button
  >

  <h2 class="mt-10 mb-3 text-xl font-semibold">Sign out</h2>
  <form method="POST" action="?/logout">
    <button class="rounded-lg border border-gray-300 bg-white px-4 py-1.5 text-sm">Sign out</button>
  </form>

  <h2 class="mt-10 mb-3 text-xl font-semibold">Delete the account</h2>
  <p class="mb-3 max-w-prose text-sm text-gray-600">
    This deletes the account and its passkeys. Its flights stay online, linked to no account: delete them first if you
    want them gone.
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
