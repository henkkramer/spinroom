# Spinroom

[Play a sample round](https://henkkramer.github.io/spinroom/) · [Connect Roon](#connect-a-roon-server) · [Choose your packs](#choose-your-packs) · [Use Roon playlists](#use-roon-playlists) · [MIT license](LICENSE)

Spinroom is a self-hosted music room for one Roon zone. Guests can request songs, scan physical music cards or draw from the host’s matched library. Play at your own pace, build a team timeline or race to buzz in.

Roon handles playback, including eligible tracks from connected services. Spinroom sends commands through the [Roon Browse](https://roonlabs.github.io/node-roon-api/RoonApiBrowse.html) and [Transport](https://roonlabs.github.io/node-roon-api/RoonApiTransport.html) APIs. An optional private receiver sends live audio to one host browser. Spinroom stores no audio files.

## Try a round in your browser

The [interactive walkthrough](https://henkkramer.github.io/spinroom/) runs entirely in the browser. Choose Timeline, Classic or Buzzer and tap **Simulate scan**. The samples use fictional songs and short original loops. No camera, Roon connection or login is needed. The two phone layouts are the same ones used by the app. In the walkthrough source, Buzzer setup lets you try team voting, trust or one shared phone.

To host the walkthrough yourself, run `npm ci --allow-remote=root --ignore-scripts` and `npm run build:walkthrough` with Node.js 24. Publish only the contents of `walkthrough/dist/` on a static host. The site uses relative asset paths and includes license notices. Keep the actual Roon app on a private network.

## Try it locally

Start with a checkout of the source. Use Node.js 24 and npm for the interactive setup and local demo. The three Roon SDK libraries are pinned to commits in the Roon Labs repositories.

```sh
git clone https://github.com/henkkramer/spinroom.git
cd spinroom
```

For the full local simulation, run the following commands.

```sh
npm ci --allow-remote=root --ignore-scripts
npm run demo
```

Open [the local demo](http://127.0.0.1:3220/). Open [the guest page](http://127.0.0.1:3220/?guest) in a private window. Try requesting a Daft Punk track, then choose **Card player → Spinroom menu → Try a sample** as host. The demo bypasses Roon and online lookups, keeps state in memory and produces no audio. Its host code is 12345678. Stop it before running the live app on the same port.

## Connect a Roon Server

Use Linux with Docker Compose. The supplied configuration uses host networking and a fixed Roon address. A single container serves the UI, pairing, search, metadata and playback controls.

1. From the checkout, run `npm run setup` with Node.js 24. It asks for your host, ports, HTTPS origin and CPUs, writes a private `.env` and leaves existing files alone. No npm dependencies are needed for setup. If you only have Docker, copy `.env.example` to `.env` and edit it. Set `ROON_HOST` to the server's IP or DNS name. Use `127.0.0.1` when Roon and the container share the host. The default extension port is 9330.
2. Keep `BIND=127.0.0.1` for a local reverse proxy. Set `PUBLIC_ORIGIN` to the complete private HTTPS origin guests will open, for example `https://music.example.net`. For a localhost-only test, leave it empty.
3. Review `CPUSET`. The default restricts the process to logical CPUs 0 and 1 and allows half a CPU in total. On a single-core host set `CPUSET=0`. Compose applies runtime limits. Build on a different machine if the playback host is sensitive to build load.
4. Start the service and read the initial private host PIN in your terminal.

```sh
docker compose config -q
docker compose up -d --build
docker compose exec -T player cat /state/host.json
```

5. Open **Roon → Settings → Extensions** and enable **Spinroom**. Open your configured HTTPS address or [the local app](http://127.0.0.1:3220/). Choose **Host access**, enter the digits without quotes, select a zone and choose **Card player** or open playlist requests. Playback starts only through user actions. No zone is chosen automatically.
6. Open the private HTTPS address on the host phone. Share the invitation QR with guests. In the card player, tap **Spinroom → Invite guests**. In the playlist, tap the QR button in the top bar. Anyone able to reach the app can request songs while guest requests are open. Keep it on your private network.

For a scripted setup, use `npm run setup -- --defaults --host roon.example.net --origin https://music.example.net --cpus 0-1` with your own addresses. The optional switches `--port`, `--roon-port` and `--offline` let you override the ports or disable online card metadata. An HTTPS origin expects a separate proxy and trusted certificate. See [Wi-Fi and camera access](#wi-fi-and-camera-access).

For a non-Docker setup, use the same environment file and run `npm ci --allow-remote=root --ignore-scripts` followed by `npm run build && npm start`. The default state directory is `.state/`. CPU affinity must be managed separately when running outside Compose.

## Change the host PIN

Open **Host settings → Change PIN** or use the key button on the card library page. Enter your current PIN and the new one twice, then select **Save PIN**. Use four to eight digits, including any leading zeros. The change applies to the whole installation. This browser keeps host access. Other host sessions return to guest access and any private playback they own ends.

The original eight-digit code works until you change it. Afterward `host.json` holds a salted scrypt hash. If you forget the PIN, stop the web service, move only `host.json` out of the state directory to a private backup, and restart. Read the newly generated host code using the setup command above. Keep the rest of the state directory intact.

## Phone layouts

The lock next to the playback device is green and open on a host phone and closed for guests. Tap it to open **Host settings**. Enter the host PIN if prompted. **Card player layout** switches every phone in the room between **Vinyl** (clock on the record) and **Sleeve** (clock beside the record). Vinyl is the default. Changing the layout keeps the current turn, guesses, scores and remaining time. A private listening session inherits the home choice and keeps its changes separate.

The dot under the device is green when Roon is connected. Tap the team name at the top to change teams between turns. The Spinroom button in the top left shows the current game. Tap it to open the **Game menu**. Hosts can choose **Game settings** or **Invite guests** here or in **Host settings**. Tap the scores to open team timelines. Longer lists of gaps scroll within the card player. **All gaps** opens the full list.

## Guided setup and nine games

Open **Card player → Spinroom → Game settings**. Choose **People → Game → Rules**. The room shares teams and DJs across games. Each game remembers its own rules and timers.

Alongside Classic, Timeline and Buzzer, try **Close Call**, **Title Bluff**, **Beat the Clock**, **Seconds for Sale**, **Risk the Stack** or **Secret Selectors**. Beat the Clock pauses for a ten-second answer after each buzz and saves every completed score on your server. Only private hosts can browse the leaderboard and its playlist and deck names. Risk the Stack lets teams keep risking points until they bank or miss, over as many rounds as you choose. See the [game night guide](docs/spinroom-play-guide.md) for private voting, paper play, generation piles, team tokens, corrections and the afterparty queue.

## Team turns and timed cards

In **Card player**, tap **Spinroom → Game settings** as the host. Add team names in turn order or leave the list empty for individual play. Choose a starting team if needed. The team on turn appears between Spinroom and the speaker. Tap it to see who is next. Opening the scanner shows who will get the next card. A successful new card advances the turn. An unresolved scan, duplicate camera frame, correction or extra listen keeps the turn. Turn off **Rotate turns** to choose the next team manually.

The first listen defaults to **30 seconds**. Both listening intervals accept 5, 10, 15, 20, 30, 45 or 60 seconds and **Full song**. Extra time follows the initial interval unless you choose another length. A new initial interval applies to the next card. **Save game settings** remembers each game's rules, goal, rotation and timers separately. Switching between Classic, Timeline and Buzzer restores the last setup saved for that game. The team list and DJs are shared across games. Starting cards, one-off turn choices, guesses and scores stay out of the saved defaults. **Play on this device** starts with the home settings and remembers its own changes across sessions.

The shared clock starts once Roon reports the matching recording playing. Buffering and manual pauses preserve the remaining time. At zero Spinroom pauses the song. In Timeline, the table decides whether to tap **Add** for another listen or **Play rest** for the rest of the song. Extra listening in Timeline is always free. In Classic and Buzzer, pay one physical token at the table and tap **Buy** on a participating phone. **Full song** lets Roon play through without a timer.

Roon sometimes shows extra performers during playback and leaves out writers listed in search results. For a slash-separated list with extra performers, Spinroom checks the title and artwork, looks for the card’s performers and verifies each name against the selected recording’s credits. If Spinroom cannot confirm the recording, check playback in Roon. The timer cannot stop an unverified song.

### Choose how to play

In **Game settings**, choose a game and enter team names. Each player opens the invitation on their phone and taps their team before the first card. A solo player can use their name as a team. For shared Buzzer, put a single scanning phone in the middle and skip joining. Team selection locks during a guarded turn. Starting over from Game settings clears scores, team selections and draw history. After a win, **Play again** keeps seats and rules. Confirm the rematch to reset scores, cards and the winner. For digital Timeline, choose fresh random starters or enter printed years. Scores and starter cards last for the current game and clear when the server restarts.

- **Classic** starts with private flips and automatic rotation. Cards show the title and artist only. **Guard the live card** blocks the next scan until the turn ends or a redraw is allowed. Choose how to reveal the song in **Game settings**.
- **Timeline** starts each team with one face-up card. Enter the starter years or choose **Deal random starters** before the first turn. Digital play uses adjacent gaps from that team’s timeline. In a game without challenges you can use **Change gap** to revise a placement until the flip. The title and artist guess is optional. Only the placement earns a point. Anyone on the active team or the host can flip the disc to reveal the song and score automatically. Both ends are inclusive. A 1994 card fits before or after 1994, including between two 1994 cards. The first team to ten cards wins by default. Choose any target from 2 to 50. For physical timelines the host chooses **Paper timeline** in Game settings. Players can then enter one or both bordering years.
- **Buzzer** needs two or more teams. Choose **Game settings → Buzzer → Answer time** for 5 or 10 seconds. The default is 10 seconds. The first buzz locks extra time and redraws for the rest of the song.

Timeline uses the saved card year or, if none is saved, the suggested year in **Card years**. If neither exists, enter the printed year and tap **Score placement**. For a paper turn without challenges or a locked gap the host uses **Game menu → Reveal paper turn**, then **Won** or **Missed**. On a shared phone, tap **Pass to** after viewing the automatic result to cover the card for the next turn.

Before the next deal, the host can use **Correct printed year** on a scored placement. This applies once to the last turn, rechecks its original gap and updates the winner. It leaves the library unchanged. To save the correction for future games too, edit the card in **Card years**. An explicit year change there also rechecks the latest eligible home placement if it has not been corrected yet.

### Timeline team tokens

Turn on **Game settings → Timeline → Use team tokens** to track tokens in Spinroom. Each team starts with two and can hold up to five. The counter next to the score shows the team on turn. Tap the score to see every team’s balance. The TV shows them too. The setting is saved with Timeline. A new game or rematch starts everyone at two again.

After the flip, the active team or host taps **Incorrect** or **Correct** for the **artist and title**. Say the answer aloud or type it before the flip. The first verdict counts. A correct answer earns one token even if the placement misses or another team steals the card. Spinroom checks the year separately. A correct placement earns the card even when the song guess is wrong.

| Action | Cost |
| --- | --- |
| Claim a rival gap with **Challenges & steals** enabled | 1 token from the challenger |
| Confirm a **Redraw** | 1 token from the team on turn |
| Use a **Joker** | 3 tokens from the team on turn |
| Add listening time or use a one-letter hint | Free |

Choose **Joker** before locking the placement and confirm the spend. The year stays hidden until the flip. The card goes into the correct gap automatically, without a challenge window. If the year is missing, the host enters it after the song check. Correcting a printed year moves a Joker card to its new position. Year corrections never charge or award tokens a second time.

### Timeline challenges and steals

Turn on **Game settings → Timeline → Challenges & steals** with two or more teams. Leave it off for the usual instant flip. Challenges hide the answer from every team until the flip. Spinroom deducts team tokens automatically when enabled. Otherwise, settle physical tokens at the table.

1. Make any optional song guess first. Choosing a gap locks the placement, pauses the recording and starts a separate ten-second countdown. Adding time, changing gaps and redrawing are now closed for this song.
2. A rival taps one free gap on the **active team’s** timeline and spends one token. The first claim on each gap wins that space. Each team gets one claim. A neutral host or the player passing a shared phone can enter claims for rivals at the table. In **Paper timeline**, enter the printed bordering years for each placement.
3. Rivals can pass. When nobody can act or the clock reaches zero, the active team or host flips the disc. If the year fits the original gap, that team keeps the card. Equal years count on either side. A challenger whose gap also fits still spends the token.
4. If the original team missed, the host taps the successful challenger to award the steal. Only matching claims can win. The card goes into the winner’s own timeline in year order and the usual turn rotation continues. No valid claim means no award.

**Correct printed year** rechecks the original placement and the rival gaps together. If a steal becomes possible, choose the successful rival before the next deal.

### Buzzer rounds

Under **Game settings → Buzzer**, choose **One buzz per song** to decide what happens after a wrong answer. This starts on for a shared phone and off for separate phones. Spinroom remembers an explicit choice with your Buzzer settings. Change it between songs.

- **On** — The first team to answer in time gets the only check. Say your answer aloud, then flip the record. The TV and every phone show the song immediately. **Incorrect** ends the song with no point, just like **End & reveal**. Scan or draw the next card when ready.
- **Off** — Only the phone that buzzed sees the song when it flips. **Incorrect** resumes the same recording for the remaining players. On separate phones the team that missed sits out until the next song. On one shared phone, track misses at the table. The answer stays hidden until a correct claim, the last team misses or the host ends the song.

Each buzz pauses the music and listening clock. On Vinyl the ring counts clockwise while listening and counterclockwise while answering. At zero, confirm **Answer provided on time?** on the shared phone or, with separate phones, on any playing phone or the host’s phone. The first tap counts. The TV and spectators cannot decide.

- **Yes** keeps the music paused for the same check as flipping the disc. Checking the answer never awards a point by itself.
- **No** keeps the answer hidden and resumes the same song with the remaining listening time, even with **One buzz per song** on. On a shared phone, track who sits out at the table. On separate phones, Spinroom locks out the team that ran out of time. If no team remains, the song ends without a point.

**One phone on the table** uses the scanning phone as the buzzer. After **Correct**, tap the scoring team to award the point. No vote is needed.

**Separate phones** require players on at least two teams before the first scan. With **Other teams vote** on, the buzzing player taps **Correct** to open a vote. Each other team that joined before the draw votes once, including teams that already missed. A majority awards or rejects the point and the host breaks ties. The song ends after a vote because everyone has seen the answer. With voting off, any seated player or the host can mark the answer. The first verdict counts and **Correct** immediately awards the buzzing team a point.

Reloading the same browser restores an outstanding confirmation or vote. If a phone cannot return, the host chooses **Game menu → Void song → Void song and keep scores**. This abandons the current answer without a point or a private reveal. Votes cannot carry over to another song.

### Reveals and private peeks

Finish your guess before tapping the card. One tap by a player on the active team pauses the matching recording and freezes the listening clock. When playing without teams or passing one phone, the scanning phone controls this pause. **Tap to reveal** ends answer entry on that phone for the rest of the card. Hiding the answer or reloading the page keeps the lock in place. Teammates who have yet to tap can still submit the team’s shared answer until the song is revealed to everyone.

With **Everyone taps to reveal**, the Classic ready count includes every connected team member when the card starts, including a host who joined a team. A neutral host, spectators, TVs, extra tabs in the same browser and library pages do not add votes. With no teams, each connected game session counts. In pass-the-phone play, only the scanner taps. A disconnected player can return in the same browser. If a player leaves permanently, the host can end or redraw the turn without revealing it. With **Host and all players tap to reveal**, a playing host’s single tap also counts as approval, in any order. A host watching from the sidelines taps once after all players are ready.

With **Opponents can peek first**, the active team or a neutral host starts the song. Each opponent can peek privately and hide the answer again without pausing playback. In Classic, anyone on the active team can tap **Flip for everyone**. That single tap locks guesses and shows the title and artist on every phone and the TV, even if an opponent had hidden a peek. In Timeline, the active team or host flips after a gap is locked. Enable **Free one-letter hints** in Timeline to see the first letter of the artist or title, even at zero tokens. In Classic, **One-letter hints for tokens** uses a physical token per letter.

### Team phones, redraws and DJs

A guest can select **Watch only** to keep their phone read-only. Where scanning is permitted, **Help scan** lets someone deal without joining a team. **Host only** keeps a neutral host in control. The shared reveal shows which teams still need to tap.

Join the same team on multiple phones to see **Your turn** together. The first teammate to tap **Lock answer** submits the shared guess. It appears on the other team members’ phones, and the form closes for everyone on that team. Buzzer rounds use spoken answers.

**One-token redraw** starts enabled. Buzzer permits it only before the first buzz. Before the shared reveal, the team on turn or the host can tap **Redraw → Spend 1 token**. Spinroom deducts a team token in tracked Timeline games. Otherwise pay a physical token at the table. Spinroom pauses the card, keeps the same team and DJ, and waits for **Scan replacement** or **Random card**. The replacement starts a fresh first listen with no previous guesses, placements or hints. A failed scan can be retried at no extra cost. Guest redraws follow **Guest scans**. In guarded games with team tokens off, the host can use **Allow redraw · no token** to correct an accidental scan.

In **Game settings → Rotate the DJ**, add names in scanning order. Choose a starting DJ or set the next DJ for a specific turn. The roster is saved separately from teams. Phones and the TV show the current and next DJ even when team rotation is off. For a shared phone, enable **Pass one phone around** and tap the DJ’s name on the handoff screen to scan for the displayed team. The existing scan permissions still apply. Remove all DJ names to hide the rotation.

Turn on **Game menu → Game settings → Complete cards only** to require a title, artist, Roon recording and year for every new scan, random draw, redraw and random Timeline starter. This setting starts off and saves separately for Classic, Timeline and Buzzer. Suggested and approved years both count, including years found for synced playlists. If a recording still needs review, Spinroom uses its first suggestion without approving it. A saved override takes priority. Incomplete cards stay in the host library for editing. Scanning one asks for another card without showing a song or changing turns.

Use **Random card** in place of scanning. By default, draws use manual and confident matches, skip cards already drawn until the pool runs out and require a year in Timeline. The recording must still be available in Roon. Open **Invite guests → Open TV scoreboard** for the read-only Turntable display. The record counts down the listen, challenge or Buzzer answer time. It shows the teams and DJs, the Classic reveal count in guarded play, and scores in Timeline and Buzzer. Timeline marks the placement with a question mark and rival claims with their team symbols. The TV shows a large orange card with the song and performers after a shared reveal. Private peeks and the buzzer’s private check stay off the TV. The home display is at `/?tv=1`. For private device play, use the TV link from that game’s invitation.

Each game has its own TV display. Close Call plots guesses on a common scale. Title Bluff shows numbered choices and Secret Selectors keeps the final four sealed until the last ballot. Risk the Stack separates the bank from the points at risk. Seconds for Sale shows how much extra music the current bid buys.

**Beat the Clock** shows the three highest completed runs today and all time in this room for the same starting decks and playlists, answer rule and clock duration or bonus. Equal scores share a rank, with newer runs first. The same team can appear more than once. The live score enters the charts at the end of the run. Only team labels, scores, ranks and short dates or times appear in the rankings. Older runs without a saved starting selection remain in host history. Set `SPINROOM_TIME_ZONE` in `.env` to an IANA zone for local midnight, such as `Europe/London`. Otherwise the server clock applies, usually UTC in Docker.

## Play on this device (optional)

Unlock **Host settings** on the private HTTPS connection and tap **Play on this device**. Wait for **This device is ready**, then use the card scanner or playlist as usual. **Test sound** in Host settings plays a quiet local tone. On iPhone, pair a speaker in iOS and choose it in Control Center. Keep Safari open. Locking the phone, switching tabs or taking a call may interrupt audio. **Resume audio** starts a fresh session. Bluetooth can switch back to the phone if the speaker disconnects.

Use the invitation QR inside the device session for guests. They can scan and flip cards and resolve missing links according to the host's settings. Only the listening tab gets audio. The private game uses the existing saved matches and starts with the home room's playback mode and selected profile. Its round, playlist history and invitations are separate. The host can still edit card mappings, which are shared. Open the full card library in the home room. Other Roon apps and displays may show the current track.

The receiver refuses to start while any zone is loading or playing. Another zone starting playback ends the session. **End session** stops the receiver. A lost listener, expired authorization or five idle minutes also release it. Choose **Return to home room** explicitly to use your saved home speaker. No transfer or grouping is performed.

### Private receiver setup

The default installation leaves this feature off. The optional Compose overlay assumes Linux with Roon Server on the same host. [Roon's Squeezebox support](https://help.roonlabs.com/portal/en/kb/articles/squeezebox-setup) is a server-wide setting and software receivers are unsupported by Roon. Check for an existing Logitech/Lyrion Media Server first. Keep TCP and UDP ports 3483 and 9000 local to this machine using a persistent firewall rule and verify isolation before enabling support. Do not publish these ports. Use permitted sources and check your streaming provider's terms.

1. Use a private HTTPS reverse proxy with WebSocket upgrades and a fixed `PUBLIC_ORIGIN`. Generate a random secret and a unique stable receiver MAC on the deployment machine. Keep the existing secret and MAC on upgrades.

   ```sh
   umask 077
   mkdir -m 700 audio-run
   openssl rand -hex 32 > .audio-route
   python3 -c 'import secrets; print("PLAYER_MAC=02:" + ":".join(secrets.token_hex(1) for _ in range(5)))' >> .env
   ```

2. The socket directory and key must be accessible to UID 1000 only. Have the private proxy overwrite the upstream request header `X-Spinroom-Route` with the exact secret on requests and upgrades. Strip that header on all guest-facing listeners. Never include the secret in a response, client bundle, URL or logs. Leave the backend loopback-only. For example, Caddy can set `header_up X-Spinroom-Route {env.SPINROOM_ROUTE}` on the trusted route and `header_up -X-Spinroom-Route` on the Wi-Fi route. Supply the secret privately to Caddy.
3. Use `docker compose -f compose.yaml -f compose.device.yaml up -d --build` or load both images in advance. The receiver waits on a Unix socket. It starts Squeezelite only on demand and has no access to the state volume or physical sound devices. Both containers default to CPUs 0–1.
4. Turn on **Enable Squeezebox Support** in Roon's Setup settings. Start device playback in Spinroom. In Roon's Audio settings enable the new player as **Spinroom Remote** and leave it ungrouped. Keep the host tab open. Spinroom verifies that the output disappears and returns with the worker, then saves the paired Core and output identity in `device.json`. To commission a different receiver, stop the app and back up that file outside the state directory before repeating setup.

The browser tests decoding with a silent packet. Stereo Opus targets 160 kbit/s. If needed, allow 48 kHz stereo PCM, about 690 MB per hour before overhead. The app does not require public signaling servers. A separate local test uses `python3 -IB tests/receiver.py` and `node tests/device-browser.mjs` after the web build. It requires libopus, OpenSSL and an installed Playwright browser. The browser test uses a temporary loopback certificate and a silent output. Run `SPINROOM_TEST_BURST=1 node tests/device-browser.mjs` to simulate 320 ms of packets arriving together. The phone drops stale audio to catch up once. Repeated decoder stalls within three seconds end the session.

## Wi-Fi and camera access

Set up a private DNS entry that resolves from guest Wi-Fi to an HTTPS proxy reachable by those phones. Configure a certificate trusted on the phones. Phone browsers require a [secure context and user permission for camera access](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia#privacy_and_security). A localhost preview on your computer does not test the phone path.

For example, with Caddy on the same host and your own private DNS and certificate configuration, add this reverse proxy under the chosen hostname.

```caddyfile
music.example.net {
    reverse_proxy 127.0.0.1:3220
}
```

Preserve the incoming Host header and allow streaming responses on `/api/events`. The invitation uses the current browser origin, so open the guest-facing address before sharing. Check client isolation and firewall rules if the site only opens from the server. Keep the service off the public internet.

## Two ways to listen

**Guest playlist** uses Roon's Queue action. Guests search on submit, pick a track and optionally add a name. The host can pause, resume, skip or close requests. Queueing respects a paused zone. Press Play as host if playback is stopped. Up next shows up to twelve entries. Requests shows the last fifty choices in this session, including songs already played. Switching zones closes requests and clears that history.

Changing the speaker in Card player keeps team seats and scores. Confirming a switch during a song pauses the matching track and gives the same turn a replacement. Finish a Buzzer decision first. Returning to Guest playlist during a game requires confirmation and leaves requests closed. Opening requests makes the current track visible to guests.

**Card player** pauses playlist requests. Participating guests can scan a printed card while **Guest scans** is on, subject to team and reveal rules. This switch starts on and remembers the host’s choice across sessions.

1. The host chooses **Card player** and taps **Spinroom → Invite guests** to show the invitation QR code. Guests can also open the same app URL on Wi-Fi. Only the host needs a code.
2. On any participating phone, tap **Scan a card**, allow camera access and center the printed QR. A photo and pasted card link also work. Images stay on the phone.
3. A match immediately invokes Play Now in the selected zone and can replace the current music. Use a dedicated zone or queue and turn off Roon Radio if you want to avoid automatic follow-on music.
4. In the default Classic game, tap the face-down record once to see the song and artist on that phone. Tap again to hide them. The next successful scan deals a new face-down card to every phone. Separate Roon remotes, TV displays and streamers may show the answer.

In private flip mode with **Complete cards only** off, an unresolved scan opens **Link this card** on the scanning phone. Choose a result or search by title or artist. The selection starts playback and saves the link for everyone. A player who wants to guess can hand their phone to someone else for this step. In guarded Classic, Timeline and Buzzer, use the host library to resolve missing recordings between games so suggestions cannot spoil the turn.

Only the host can pause playback, manage saved mappings, check a card without playing it, choose a zone or disable guest scans in **Host settings**. To verify a match, choose **Game menu → Check without playing**. Switching back to Guest playlist restores the previous request setting and can expose the current track.

### Roon profiles

Under **Host settings → Roon profile**, the host can choose a shared playback profile for new cards and playlist requests. Spinroom loads the choices from the paired Roon Server when settings open. The app leaves Roon’s default in place until the host chooses a name. Profile names are private to the host. A guest’s request nickname is a separate display label.

Selecting a profile changes the whole room immediately. Tap **Save as default** to keep that choice across Spinroom restarts. A check mark identifies the saved default. You can switch temporarily without changing it. To stop pinning a specific profile, select **Roon default** and save it. On upgrade, Spinroom keeps the previously stored selection as the room default.

Spinroom checks a named profile in the same Roon Browse session as each search and stops if Roon cannot confirm it. Changing profiles expires pending search results and leaves the current song and queue alone. If Roon has multiple profiles with the same name, give them distinct names before selecting one in Spinroom.

### Use Roon playlists

Open **Host settings → Roon playlists** or `/?admin=1&panel=matches&playlists=1` in the home room. Choose a Roon zone and the profile that owns the playlists. The **Playlists** tab is separate from the guest request queue.

1. Tick the playlists you want. **Show tracks** previews up to five entries without playing them. **Refresh list** reloads names from Roon.
2. Choose **Packs**, **Playlists** or **Both** for **Random card** and **Deal random starters**. The default is **Packs**. A QR scan always uses the scanned card. The same saved selection applies to **Play on this device**.
3. Choose **Save & sync**. Spinroom reads enabled lists in pages while Roon is idle. It keeps each completed list in private storage and suggests years. You can close the page during a sync. Pause and resume from Playlists. To switch between already synced lists, tick or untick them and choose **Save**. Disabled lists keep their recordings and years.
4. If dates are still missing, choose **Find by album** on an enabled playlist. Spinroom checks just that list and keeps all previously dated songs. The progress panel counts albums checked and songs dated.
5. Open **Review years** on a list to check suggested dates, approve them or type replacements. A saved host year always wins. Classic and Buzzer can draw songs without a date. Timeline needs a year for every song, including starters. For a different recording or performer credit, choose the list in **Recordings**.

The progress panel shows the playlist being read, entries checked, cards saved and how many have a year. A complete list replaces the previous copy in one step. Playing music on **any Roon zone** puts the job on hold. The panel names the zone and resumes automatically after playback stops. The online pass shows how many missing dates were checked, how many were found and when a busy provider will be retried. You can change the draw source during that pass. Choose **Find missing years** to work on songs already imported without reading the playlists again.

Spinroom checks saved card dates and Roon metadata first. With online lookups enabled, the **MusicBrainz** checkbox sends a missing song’s title and artist to [MusicBrainz recording search](https://musicbrainz.org/doc/MusicBrainz_API/Search/RecordingSearch). Playlist names, audio, account details and Roon identifiers stay private. Uncheck it before syncing for local-only dates, or disable all online metadata lookups with `ONLINE_LOOKUP=false`. Spinroom alternates between playlists and waits at least 1.3 seconds between MusicBrainz requests. If the service is busy, Spinroom backs off, honours the server’s retry time and revisits failed songs up to twice. Saved results are preserved. An interrupted online year pass resumes for the same saved selection after a restart. A manual pause cancels automatic resumption. Check dates for reissues and live recordings.

For a second opinion on missing dates, select **Also search Apple’s iTunes catalogue** before starting **Find missing years**. This optional [iTunes search](https://performance-partners.apple.com/search-api) runs only when MusicBrainz is busy or has no usable match. Spinroom sends a song title and, for simple credits, its artist. It checks full performer names locally, waits at least 3.4 seconds between Apple requests and keeps only suggested dates and their source. Set `ITUNES_COUNTRY` to a two-letter storefront code (default `NL`). A search can return a reissue, so check the suggested year in the library. You can resume pending work with the same providers after a restart.

**Find by album** works with previously synced playlists. It reads the Roon Albums list in pages and checks the artwork key and performer locally. If needed, set `ROON_MENU_ALBUMS` to the translated menu label. Albums outside your Roon library may lack usable details. Spinroom skips ambiguous artwork and common compilation, live and reissue labels.

The album pass checks Roon album dates and consistent years from at least two other songs on the same album. You can also add a private `playlist-album-catalogue.json` in the state directory containing entries such as `[{"album":"Volume 4","artist":"Example Band","year":1994}]`. For a streaming album missing from the Roon library, an optional `artwork` field can hold its exact Roon image key. The performer must still match. Ambiguous covers are skipped. Back up the catalogue alongside your playlist data. With online lookup enabled, Spinroom sends only the album title and artist to [MusicBrainz release group search](https://musicbrainz.org/doc/MusicBrainz_API/Search#Release_Group) and optionally iTunes. One result can fill several gaps. These dates appear under **Needs review** with the album name and source. A single may predate the album. Check the year before approving it.

For extra local coverage you can supply a private `playlist-catalogue.json` and an optional `playlist-catalogue-extra.json` in the state directory. Use a JSON array of records like `[{"title":"Example Song","artist":"Example Band","year":1994,"source":"My chart"}]`. Use a catalogue you have permission to use. The next sync or **Match years** checks full artist names inside Roon credits, tolerates remaster labels and checks for conflicting dates. Suggestions are marked for review. Host-approved years are preserved.

Sync after editing or reordering a list in Roon. Spinroom checks the expected title, artist and artwork before playing a playlist entry and skips stale entries. Duplicate songs across selected sources count once in random draws. Roon must expose the playlist and its individual tracks to the selected profile. If necessary set `ROON_MENU_PLAYLISTS` to the localized label. Identical playlist names with indistinguishable metadata need distinct names. A host can enable up to 100 lists, with a limit of 10,000 songs per list and 20,000 stored entries across all lists. Include `playlists.json`, `playlist-years.json`, `years.json`, `pending-playlist-years.json` and any private catalogue in backups.

### Choose your packs

Tap the lock and open **Host settings → Card library → Packs** or visit `/?admin=1&panel=matches&packs=1` on your own server. A new installation starts with no packs enabled. Upgrades keep the existing selection.

1. With online lookups enabled, Spinroom reads the [publisher’s pack index](https://hitster.jumboplay.com/hitster-assets/gameset_database.json). Search by market, name or code. Tick each pack you own. Unsaved selections and filters survive switching between the three library tabs. Save before reloading or leaving the page. **Refresh list** picks up new editions. The last successful list remains available offline.
2. **Save packs** changes the active library and random draw pool without searching Roon. Unticking a pack keeps its recordings, manual matches and years in your private storage. Re-enable it to use them again. With library defaults, a direct scan still works independently of the draw pool.
3. Expand **Sync to Roon**, choose one enabled pack or all of them and tap **Sync to Roon** (or **Save & sync to Roon**). Spinroom looks up unresolved recordings and missing years. It never adds albums to Roon or starts playback. Pair Roon and choose a zone first. The job waits while music is playing, a private receiver is active or playlist requests are open. You can pause and resume it.
4. Use **Recordings** to approve alternatives and **Card years** to correct dates. A recording’s release date can belong to a reissue. These dates are marked for review. Saved manual links and confirmed years take priority. Some cards have missing or unavailable metadata.

The catalogue and current selection are stored in `pack-directory.json` and `enabled-packs.json`. To supply custom initial ranges, set `CARD_DECKS` before first launch as shown in `.env.example`. Each edition has a display ID, a name, its QR region and edition identifier, a count and optionally a first number (`start`, default 1).

### Room analytics

Open **Host settings → Card library → Analytics** from Home or bookmark `/?admin=1&panel=matches&analytics=1`. Sign in with the private Home owner PIN. Anyone with that PIN and private access has the same owner privileges. Guests and TV screens have no analytics access. Use **Refresh** to read the latest totals. The page does not poll the server.

- A session begins on the first card. Closing the room or 30 minutes without play ends that gathering. Returning to the same board after a break counts another session. A new game or rematch counts only when its first card is played.
- A team counts once per session by its name, ignoring case. Three teams playing two games together count as three teams. Beat the Clock uses one shared team.
- Game time includes the intervals between game actions, including guessing and scoring. Idle breaks, lobbies and gaps between games are excluded. Music time measures the matching game recording while playing. Pauses, previews and other music in the player are excluded.
- Totals start with the first card after installation. No listening history is imported. The owner’s private device games count under Home. The server coalesces saves to `game-analytics.json` in its state directory. It keeps totals, room identifiers and labels, and first and last activity times. Analytics keeps no team roster, host email, invitation credential or song history.

### Card library

The Home library follows a six-page structure. Keep this order and the existing bookmarked links when extending the admin interface. The first page controls a room’s playable set. The other five manage the underlying inventory. **Game flags** is an inbox shared across the pages.

| Page | What the host does |
|---|---|
| 1 · Game selection | Pick enabled packs and synced playlists, filter or select several, then save for this room. Use **Follow library defaults** to return to the source mode on Playlists. |
| 2 · Playlists | Import or refresh Roon lists and track sync progress. Choose the default draw source for rooms following library defaults. |
| 3 · Packs | Refresh the Hitster catalogue, enable owned packs and update their cards. |
| 4 · Recordings | Match to Roon, audition suggestions and approve or replace a recording. |
| 5 · Albums | Find missing playlist dates from albums. Online providers are optional. |
| 6 · Card years | Compare suggestions and approve or correct dates. |

A saved game selection limits random draws, starters and scans. It leaves the music inventory intact. The Home selection survives restarts. A private listening room has its own temporary selection. When the library defaults apply, scans remain independent of the draw source. Finish a live card or clock run before changing its selection. Newly enabled sources join the default pool according to the source mode. Add them explicitly to custom selections.

After a reveal, open **Table tools → Flag a song or year** to save a private note without changing the score. Disputed or corrected dates, uncertain piles and set-aside recordings also appear in **Game flags**. A flag does not change library metadata. Review the song or date, then resolve the flag. **Return to play** releases a set-aside recording. Back up `game-flags.json` and `held-recordings.json` with the room settings.

Open **Host settings → Card library → Recordings** or bookmark `/?admin=1&panel=matches`. The library is host-only. Each card is identified by its edition and printed number.

1. Select all editions or a single deck and choose **Match all cards** or **Match edition**. Each check searches Roon without starting playback. Close guest requests first in playlist mode. Matching waits during music playback on any Roon zone and yields between searches. You can close the page while it runs, pause it or resume it later.
2. **Matched** entries have a confident title and performer match. **Needs review** lists up to five close options ranked by title and artist. **No result** means the searches returned no close recording. **Lookup failed** means the provider or Roon could not complete the check. **Unchecked** entries have no completed check. Choose **All unresolved** to revisit gaps. A failed provider request never replaces a usable result.
3. In **Needs review**, choose **Approve** to save the first suggestion in one tap. To use another recording, select it in the list and choose **Override**. Selecting a recording alone makes no changes. Turn off **Show all suggestions** for a compact list. You can still expand alternatives for any card. The confirmation offers **Undo**.
4. Choose **Search** to find another recording in Roon, or **Override** on an already linked card. Check the names under **Performers shown on the card**, then **Save match**. **Edit performers** corrects a credit without changing the chosen recording. Manual choices take priority across restarts and every batch skips them. Removing a manual choice restores automatic lookup. Changes take effect on the next scan.

Tap **Play** beside a suggestion, manual search result or saved recording to hear it on the device shown in the playback bar. The bar lets you pause or resume while you compare results. Play uses Roon’s Play Now action. It can replace current music and affect the queue. Spinroom asks first if unrelated music is playing. Selecting and saving stay separate from listening. Finish a live turn first. In Classic, the host can use **Game menu → End turn**.

**Card mappings** also lets the host listen before saving a replacement. For **Play on this device**, open **Host settings → Card library** inside the private session to keep its audio connected. Recording changes are shared with the home library. Start a pack sync or edit card years from the home room.

When recordings have the same title and artist, choose **Compare credits** to see how Roon distinguishes them. Quick approvals use the printed artist if Roon provides an unconfirmed credit list or only part of a duet. The search dialog lets you enter the performers yourself or choose **Use printed artist**.

The room saves metadata in `tracks.json` and `performers.json`, automatic results in `matches.json` and overrides in `cards.json`. Batch progress is checkpointed every ten cards and on pause. After a restart, start the default check again to process remaining cards. Roon search keys stay in memory. A search result cannot guarantee that a specific recording will remain available.

### Card years

Open **Card library → Card years** or `/?admin=1&panel=matches&years=1`. Filter by edition and use **Match years** to suggest dates from local metadata and matching title and artist pairs with a single known year. **Needs review** highlights conflicts and estimates. Approve a suggestion or enter the year from the physical card and choose **Override**. Approved dates in `years.json` take priority over future matches. Changing a recording leaves the card year intact. Editing the year when scoring affects that turn only.

To supply a private catalogue, put an optional `year-hints.json` in the state directory before starting Spinroom. Key each entry by source ID or normalized card key. A source ID takes precedence if both are present. For example, `{"nl/aaaa0001/99999":{"year":1974,"source":"My catalogue","alternatives":[1975]}}` suggests a year and flags another for review. Hints work immediately. The public app ships without a full card catalogue.

### Card lookup

- Anyone in the game can scan a printed `hitstergame.com` link. Hosts can also use direct `open.spotify.com/track/…` links and Spotify track URIs. The scanner accepts printed links with or without the protocol prefix. For instance, `www.hitstergame.com/nl/00042` identifies Dutch Original card 42. The number alone contains no title, artist or year. Scan inside Spinroom to route playback to Roon.
- An explicit edition in the path wins. Dutch links without an edition default to Original. For another legacy printing, set `LEGACY_EDITIONS` in the environment file using its region and SKU. The [Dutch publisher FAQ](https://hitstergame.com/nl-nl/pages/faq) lists the available physical editions.
- For Roon playlist imports, see [playlist year lookup and privacy](#use-roon-playlists).
- With `ONLINE_LOOKUP=true`, entering card mode preloads an in-memory edition index from the publisher. On a cache miss Spinroom uses the identifier to read the title and credited performers from the public Spotify embed page. Duets retain both performers. The longer Roon credit string is kept internally to find the recording again. No Spotify login or playback is involved. These external formats can change or become unavailable. There is no bundled deck, audio, artwork or remote script.
- Spinroom checks the normalized title and artist against the chosen recording before playback. With **Complete cards only** enabled, this can be the top suggestion for a card under review. All credited performers must be present for a duet. Roon sometimes lists composers first. A background search by artist and title can accept a trailing artist credit when it appears in the first eligible exact result and has a unique lineup. A broad search or a fresh scan needs stronger evidence for a secondary credit, such as a second version with the same contributors in a different order. A conflicting acoustic, tribute or karaoke credit moves that version to review. After upgrading, choose **All unresolved** to recheck older secondary credits. Credits alone cannot guarantee a particular recording. Availability depends on your Roon library and connected services.
- In private flip mode with **Complete cards only** off, if a confident match is missing, Spinroom shows the scanner the results it already has. If the combined search found nothing usable, it tries the title alone once. If no card details are available, type a title or artist. Guests can only link a card from their own unresolved scan while guest scans are enabled. A new scan replaces pending suggestions. The host can also use **Change card link** after their own scan to play a replacement immediately.
- Open **Host settings → Card mappings** to review manually linked cards from any phone. Filter by card number, artist or title. Choose a card, search Roon and tap the replacement to save it without interrupting playback. **Remove mapping** restores automatic lookup after confirmation. The next scan uses the new choice. The title, credits and query are stored in `cards.json` and searched afresh because Roon item keys are session-specific. Automatic metadata stays in a separate cache.
- In the demo, paste `www.hitstergame.com/nl/90003` as a guest to try selecting a suggested song. Use `www.hitstergame.com/nl/99999` to try a card with no details.
- Set `ONLINE_LOOKUP=false` to use only saved metadata and your own links. While the app is stopped you can add entries to `cards.json` in its state directory. Use one JSON object keyed by normalized card identifiers. Here is a fictional example.

```json
{
  "nl/aaaa0001/99999": {
    "title": "Northbound",
    "artist": "Example Quartet"
  }
}
```

To test **metadata only**, run `node scripts/check-cards.mjs 'YOUR_SCANNED_URL'` from the source checkout. The command contacts the public providers, prints timings without the answer, and keeps no files. It does not contact Roon.

## Performance and operation

- One Roon connection serves all browsers. The app subscribes to zone changes and a 13-item queue window, releasing the queue subscription in card mode. It makes no history requests, library scans, volume changes or grouping changes. Playback progress is interpolated by each phone.
- Searches and commands run one at a time with a four-request waiting limit. A submitted search uses a short sequence of bounded Browse and Load calls. There are sixteen rolling guest search slots and a separate card session. Selection tokens expire in two minutes or on slot reuse. The server rejects duplicate song requests for a minute and repeated scans of one card for four seconds.
- The recording cache stores metadata locally. Roon still has to resolve the track and start the output. The `Server-Timing` response header measures server processing through command acceptance. Measure time to first audible music separately. A slow Roon Core, streaming provider or audio device can affect that interval.
- The Docker state volume holds the host code, pairing credentials, selected zone, profile, mode, guest scan setting, saved links and lookup cache. Keep that volume private. Back up the volume before upgrades. Omit `-v` when stopping Compose to keep the data. A restart closes guest requests, ends web sessions, and clears in-memory request history.
- A session lasts twelve hours. Nicknames are remembered in the guest browser. Use **Change PIN** to update host access without a restart.
- For a translated Roon menu, set the exact labels in `ROON_MENU_LIBRARY`, `ROON_MENU_SETTINGS`, `ROON_MENU_PROFILE`, `ROON_MENU_TRACKS`, `ROON_MENU_QUEUE` and `ROON_MENU_NOW`. English and common Dutch labels are recognized. Unknown actions are rejected.
- `GET /healthz` checks the HTTP service. Check pairing and zone availability in Host settings. If Roon reports a timeout, inspect the zone before retrying. Spinroom does not replay timed-out commands.

## Verification

```sh
npm test
node tests/setup.mjs
npm run build
npm run build:walkthrough
npx playwright-core install chromium webkit
npm run test:walkthrough
BROWSER=webkit npm run test:walkthrough
npm run test:browser
BROWSER=webkit npm run test:browser
node tests/table-browser.mjs
BROWSER=webkit node tests/table-browser.mjs
node tests/rounds-browser.mjs
BROWSER=webkit node tests/rounds-browser.mjs
node tests/layout-browser.mjs
BROWSER=webkit node tests/layout-browser.mjs
node tests/games-browser.mjs
BROWSER=webkit node tests/games-browser.mjs
node tests/turntable-browser.mjs
node tests/playlists-browser.mjs
docker compose build player
docker compose -p spinroom-check -f compose.yaml -f tests/isolated.yaml run --rm --no-deps -T player node --input-type=module - < tests/container.mjs
```

The tests use a loopback Roon protocol simulator, synthetic QR frames and an isolated container. The container check expects CPUs 0–1 by default. It disables external networking and uses a temporary state directory. Real deployment still needs an end-to-end check with physical cards, guest Wi-Fi and a listener at the intended output.

## Credits and license

Spinroom’s original code and walkthrough use the [MIT license](LICENSE). Dependencies, fonts and other third-party materials retain their own licenses. The public source contains no collection of card mappings, card images or commercial audio. Use your own cards, library and permitted streaming services.

Spinroom is an independent companion for physical music cards. The [Party Mode extension](https://github.com/stubaggs/roon-extension-party-mode) inspired the guest request flow. Spinroom is not affiliated with Roon Labs, Spotify or the publishers of Hitster.
