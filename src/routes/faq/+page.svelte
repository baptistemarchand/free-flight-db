<svelte:head>
  <title>FAQ — Open IGC Database</title>
</svelte:head>

<h1 class="mb-4">FAQ</h1>

<h2 class="mt-8 mb-4 text-xl font-semibold">How do you anonymize the data?</h2>

<p class="my-4 leading-relaxed">We remove these from the file:</p>

<ul class="my-4 list-disc pl-5 leading-relaxed">
  <li>the names of the pilot and passenger</li>
  <li>the glider's registration and competition number</li>
  <li>the instrument's serial number</li>
  <li>all comments</li>
  <li>the digital signature, because it can be used to check a guessed name</li>
</ul>

<p class="my-4 leading-relaxed">We keep the GPS track, the date, and the glider and instrument models.</p>

<p class="my-4 leading-relaxed">
  This happens in your browser, before the file is sent. If you use the API, it happens on our server, before the file
  is saved. The original file is never stored.
</p>
