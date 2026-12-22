<svelte:head>
  <title>FAQ — Free Flight Database</title>
</svelte:head>

<h1 class="mb-4">FAQ</h1>

<h2 class="mt-8 mb-4 text-xl font-semibold">How do you anonymize the data?</h2>

<p class="my-4 leading-relaxed">
  Every flight is anonymized, unless you tick the box to publish the pilot's name. We remove these from the file:
</p>

<ul class="my-4 list-disc pl-5 leading-relaxed">
  <li>the names of the pilot and passenger</li>
  <li>the glider's registration and competition number</li>
  <li>the instrument's serial number, and the id that some instruments hide in the competition class</li>
  <li>all comments</li>
  <li>the digital signature, because it can be used to check a guessed name</li>
</ul>

<p class="my-4 leading-relaxed">We keep the GPS track, the date, and the glider and instrument models.</p>

<p class="my-4 leading-relaxed">
  This happens in your browser, before the file is sent. If you use the API, it happens on our server, before the file
  is saved. The original file is never stored.
</p>

<h2 class="mt-8 mb-4 text-xl font-semibold">Can someone still recognize me?</h2>

<p class="my-4 leading-relaxed">
  Yes, it's possible. The track shows where and when you flew, so someone who knows that, or who finds the same flight
  under your name on another site, can tell that it's yours.
</p>

<h2 class="mt-8 mb-4 text-xl font-semibold">How do I remove a flight?</h2>

<p class="my-4 leading-relaxed">
  If you uploaded it while signed in, delete it from <a class="text-blue-600 hover:underline" href="/account"
    >your account</a
  >. Otherwise, email
  <a class="text-blue-600 hover:underline" href="mailto:privacy@free-flight-db.org?subject=Flight%20removal"
    >privacy@free-flight-db.org</a
  > with the links of the flights you want removed. You don't have to give a reason.
</p>

<h2 class="mt-8 mb-4 text-xl font-semibold">Do I need an account?</h2>

<p class="my-4 leading-relaxed">
  No. An account only lists the flights you upload while signed in, so that you can delete them or fix their glider. It
  takes an email address and a password, and the address is never published.
</p>

<h2 class="mt-8 mb-4 text-xl font-semibold">Will you ever make the data private, or make me pay for accessing it?</h2>

<p class="my-4 leading-relaxed">No. The goal is for donations to pay for the hosting costs.</p>

<h2 class="mt-8 mb-4 text-xl font-semibold">What's your privacy policy?</h2>

<p class="my-4 leading-relaxed">
  It's on the <a class="text-blue-600 hover:underline" href="/privacy">privacy page</a>.
</p>

<h2 class="mt-8 mb-4 text-xl font-semibold">Is this website open source?</h2>

<p class="my-4 leading-relaxed">
  Yes : <a class="text-blue-600 hover:underline" href="https://github.com/baptistemarchand/free-flight-db"
    >github.com/baptistemarchand/free-flight-db</a
  >.
</p>
