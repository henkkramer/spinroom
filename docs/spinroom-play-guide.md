# Spinroom · Game night

[Choose a game](#six-games-to-try) · [Play at the table](#timeline-and-the-physical-table) · [Correct a turn or save favourites](#correct-mistakes-and-save-favourites)

## Play locally

Use Node.js 24 and run `npm run demo` in the project directory. Open the local address the terminal prints. Choose **Card player → Spinroom → Game settings**. The demo has simulated playback and sample tracks. Closing the server clears demo data. For a second seat use a private browser window with `/?guest`. A second tab in the same window shares the original seat. Use `/?tv=1` for the public scoreboard.

1. **People** — For a quick trial, choose **One phone** and enter four names. Add DJs if the scanner should move separately from the team turn. For a private game on one phone use folded slips and a neutral reader. With multiple phones, choose **Team phones** and have each team join before the first draw.
2. **Game** — Tap a record to open its rules. The player count on each record tells you whether the current roster fits. You can step back and keep edits in the open setup. The game stores the last saved rules and timers separately for each mode.
3. **Rules** — Save when ready. If switching games or removing a team during play, check the reset option deliberately. It clears the current game. Closing the dialog leaves play unchanged.

Open **Spinroom → Table tools** for recovery and special actions. The TV can be left in the same tab for every game. It gets the public result when the game permits a reveal.

## Six games to try

### Beat the Clock

**Try first** — Choose Earn time, Easy and Both. Tap **Buzz!** when you recognise the song. The music and shared clock pause. Say the artist and title within ten seconds, flip the record and check the credits. A correct answer earns one point and eight seconds on Easy. The total can exceed a minute.

- At zero on the answer clock, Spinroom asks **Answer provided on time?** Yes reveals the credits for checking. No ends that card with zero points and no bonus. Start the next song with the listening time you had left when you buzzed.
- Fixed time lasts 1, 3 or 5 minutes. Earn time starts with 60 seconds. Hard adds 3 seconds per hit, Medium adds 5 and Easy adds 8. The game keeps the difficulty you selected before this update. Earlier runs retain their actual bonus seconds.
- Choose Title, Artist or Both. With a single credit, check the large text. The smaller line is for reference. With Both you need both credits. A miss adds nothing.
- Loading, buffering and checking are free. Use one collective pass per run. It keeps the time already spent off the clock.
- **Pass the final word** rotates the caller after each card in the order listed in People. Everyone can help, but only the caller buzzes, gives the final answer and flips. Pass a shared phone to that person. Everyone plays for the same score.
- Enter a team name in Rules or leave it blank to use the names in People. The previous best compares runs with the same team, clock and answer rules. Fixed time also compares your pace with that run.
- In the host’s **Game menu → All-time high scores**, filter completed runs by clock, duration or bonus, and answer. Each new entry includes the date and the playlists or decks actually used. Earlier saved bests show where details were unavailable.

### Close Call

Each team seals a year and margin. Move the slider by five years or fine-tune by one. A hit including either endpoint pays 1 point within five years, 2 within two or 4 for the exact year. In Rules choose **Rounds**, **Multiplier ×** and **Uses per team**. The defaults are eight rounds and one double per team. Choose zero uses for no boosts. A miss uses the multiplier. A void returns it. A rescore applies the same wager once.

The ranges appear together before the year. On paper, collect all slips before entering them on the host phone. If the printed year disagrees with the saved date, use **Dispute year → Rescore** before drawing again. Every interval is recalculated. Void the song if the year cannot be resolved. After the chosen rounds, tied leaders share first place if **Sudden death** is off. With it on, only the leaders guess a fresh year without margins or boosts. The smallest absolute difference wins, even if nobody is exact. If several guesses are equally close, only those teams play the next song. Repeat until one team wins.

### Title Bluff

Let the clip finish or choose **Start writing**. Each team gets 25 seconds to invent a title. Pass to skip writing and still vote. Two inventions are needed. Real titles and repeats need a replacement. **Read titles like a DJ** presents the shuffled titles one at a time.

Choose a title other than your own. A correct vote earns 2. Each rival who chose your invention earns you 1. After six songs, real titles found break ties.

### Seconds for Sale

Use a neutral host. In Rules choose **Print bid cards** for a set per team. Listen for three seconds, then bid for 0, 3, 7 or 12 more. The cheapest bidders answer privately. For a shared phone, lay the bids down together, enter them in one pass and hand the reader folded answers.

The DJ opens the private check and judges every tied bidder. Each correct team at the first successful price gets 2. If all miss, only the difference to the next bid plays. The TV never displays a failed guess. The lowest successful bid breaks a tie after eight songs. **Seller’s choice** lets each team choose a broad era once.

A changed recording or a detected overrun voids the auction. The app measures confirmed transport time. Speaker and browser output delay still needs checking with a real player, especially for three-second clips.

### Risk the Stack

Name the decade. A hit adds 1 point to the stack. Choose **Bank** to keep it and end the turn, or **Risk it** to continue. Each hit adds one more point than the last, bringing the stack to 1, 3, 6, 10, 15, 21 and so on. Keep going as long as you like. A miss loses the entire unbanked stack. Previously banked points are safe.

**Change every third card** asks for the artist and title on cards 3, 6, 9 and so on in each stack. With **Other teams vote** enabled, each rival team marks Correct or Incorrect once. On one phone the host enters each team’s vote. On separate phones the first vote from the team counts. The host breaks an even split. Decades always score automatically. The host can correct a disputed year before the team banks or continues.

Set the number of rounds in Rules. The default is three. Each team gets one turn per round, however many songs it risks. The highest banked total wins. Tied leaders play one extra stack each and share the win if still tied. The recap includes the biggest loss and the best successful gamble.

### Secret Selectors

Use four to eight players. Search for and privately pick two different recordings per person. Everyone votes for another player. Pick a decoy if it is your song. Lock every vote to see the vote split, then let the host reveal the selector. The decoy does not count towards scoring.

A correct identification earns 1. The selector earns 1 for fooling at least half the others. All four final ballots are locked before their selectors appear. Use **Finish and clear selectors** after the recap. The room drops ownership information. Correct identifications break a tie. Use **Table tools** to remove a departing player and their unused picks.

## Timeline and the physical table

| At the table | In Spinroom |
|---|---|
| Different generations | Enable **Give each team a pile**. Assign a name per team. In **Table tools → Printed pile labels**, scan a card silently and confirm its printed label. A mismatched scan waits for a host decision. Save the label and scan again. The room retains labels. |
| First player | **Oldest song starts** draws or scans temporary dated cards. Only tied teams repeat. In generation play the temporary pile is Vinyl. These cards never score or start music. |
| Starting rows | **Deal random starters** uses the teams’ own labeled piles. A pool needs enough separate dated recordings. For manual starters use the printed cards from the assigned stack. |
| Cooperative play | **Beat the box together** shares one row, one starter and five lives. Ten cards wins. A miss costs one life. Rotate the deciding player. |
| A long row | Open **Full timeline** from the game menu and turn the phone sideways. Drag the sleeve to a gap or use the plus buttons. Read the neighbours and confirm. Main-screen gap buttons remain available. |
| Challenge | Rivals have up to ten seconds to claim an unoccupied gap or pass. Once nobody can act, the active team or host can flip early. Equal years favour the original placement. |
| Physical settlement | Enable tokens and optionally **Physical tokens only**. In physical play the receipt shows movements and the table keeps the balances. Digital teams begin with two and can hold five. Time extensions and Timeline hints are free. |
| A fresh face-up card | Choose **Trade three** in place of the Joker. A request during play waits for the placement to settle. Complete the trade in Table tools. It keeps the turn and DJ and starts no audio. |
| Five-second bet | Reserve a token before the first sound. Declare whether the team answered before extending the music. A hit returns the stake plus a token, up to five. An interrupted start refunds it. Placement scoring continues separately. |
| Replay | Enable **Replay the intro once**. Use **Table tools** after the original timed clip pauses. Only a player reporting seek support on the same recording offers this action. |

## Correct mistakes and save favourites

- **Change last song** recalculates the bonus from the pre-verdict balance. It leaves the placement alone. **Correct printed year** deals with placement errors.
- **Undo the last turn** previews the affected scores, card, tokens, winner, team and DJ before you confirm. The exposed card stays out. Use **Void this song** to abandon an unfinished private round. Sealed selectors have their own recovery rules.
- **Set aside** records a private repair note, unwinds the turn and excludes the link. Fix the match in the library, then return it through **Table tools → Set aside**. The original year and mapping stay available for review.
- Tap the heart on a revealed track. **Preview afterparty** lists unique songs in order. Check the destination before tapping **Append once**. A changed speaker requires a fresh preview. If Roon loses contact during a queue command, check its queue before retrying. Spinroom avoids reissuing a command that might already have reached the player.
