# Privacy policy: Inkwell for Google Docs

Last updated December 23, 2026.

Inkwell for Google Docs is a browser extension with one purpose: counting the words in the Google Docs you link to your Inkwell account, and logging that count in Inkwell. Inkwell is self-hosted, so the server it reports to is one that you or someone you know runs.

## What it reads

- **The text of the Google Docs you link.** While your browser is open, the extension asks Google for a plain-text copy of each linked doc every 5 minutes, using the Google account you're signed in to. It counts the words in your browser, then discards the text. The text is never stored or sent anywhere.
- **The addresses of open Google Docs tabs.** These show which of your Google accounts a linked doc belongs to. They are not sent anywhere.
- **Your Inkwell display name**, when you connect, to show which account is in use.

It doesn't read docs you haven't linked, or any other browsing.

## What it sends

Only the word count of each linked doc, and only to the Inkwell server you connected. The developers of the extension receive nothing. There are no analytics or ads.

The Inkwell server stores the count, the doc's address, the name you gave it and the time of the last count. The person who runs that server can see them.

## What it keeps in your browser

- The address of your Inkwell server, an access token for it that can only see your linked docs and send their word counts, and your display name
- The list of linked docs, their word counts and any error from the last check
- Which of your signed-in Google accounts opens each doc, as a number such as "1"

Choosing **Disconnect** or removing the extension deletes all of this. **Disconnect** also cancels the token if your Inkwell server can be reached. You can cancel it yourself in Inkwell under Settings, and unlink a doc on its project's page.

## Limited use

The use of information received from Google Docs complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/policies), including the Limited Use requirements. The information is used only to count words for you. It is never sold, used for advertising or credit decisions, passed to anyone other than the Inkwell server you chose, or read by the developers.

## Changes and questions

Changes to this policy appear on this page, with a new date at the top. For questions, open an issue at <https://github.com/landbryo/inkwell/issues>.
