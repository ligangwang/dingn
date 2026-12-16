# Mission 001 · 100 new Dingn Drive players

December 16, 2026 through January 14, 2027 inclusive, UTC. Organic acquisition only. Aim for 24 new drivers by day 7, 47 by day 14, 70 by day 21 and 100 by day 30.

## Measurement

A new player is one non-test account created in the window that reaches 30 seconds of movement in one Dingn Drive session while signed in. Automatic scenic tours qualify. The game reports the milestone, so this is an engagement measure, not proof of human identity. Multiple devices and repeat drives count once. Count a first return on a later UTC day once. Existing accounts appear in all signed-in drivers and are excluded from acquisition.

The Dec 9–15 baseline was 3 Drive opens, 139 sitewide game opens and 0 new Firebase accounts. No historical account linkage exists. Do not infer a player conversion rate from browser visits, crawler requests or page loads. The mission aggregate begins when telemetry is deployed and first received. Check the coverage date before comparing days.

## Daily work

The existing 9 a.m. growth automation coordinates these assignments in one report.

- Analytics reads `node scripts/mission-report.mjs`, then checks the distribution, registration and traffic reports in sequence. Compare daily acquired and returned counts with the previous full UTC day. Remaining pace is the outstanding count divided by remaining calendar days. Separate unavailable readings from zeros.
- QA checks the tagged link, the movement milestone and the return path from account creation. Open https://dingn.com/opt-out first in every browser profile. Test counting with local fixtures. Never pad production numbers with QA accounts.
- Growth prepares one placement for approval. Track the first recorded browser source. Separate old browsers and unknown sources from campaign traffic. Do not post, message or spend without explicit permission.
- Product checks whether guests reach the end-of-route invitation and can resume from the original link. If traffic arrives without gameplay, investigate load and navigation first. If people play but never register, test the invitation.
- Review each Monday. After seven complete days, expand only placements that brought new drivers. When no one played, check telemetry and distribution before changing the signup flow.

## First experiment

Start with one friend group. Ask for feedback on the first bend and invite a second attempt under the player's own name. The link opens paused. Tell people to choose **Drive from here** and accelerate.

> Can you take the first bend above the Golden Gate at sunset without touching the rail? Choose **Drive from here** and use the arrow keys or touch controls. Try it once as a guest, then create a free account and take another run under your own name. Which turn gave you the most trouble?

[Try the sunset drive](https://dingn.com/play/dingndrive/?course=bridge&at=15&light=sunset&fog=1&utm_source=friends_bridge01&utm_medium=referral&utm_campaign=sunset_drive)

## Release checklist

Review the updated privacy disclosure and the campaign-specific deduplication records before publishing. The dashboard reads aggregate data only. Confirm the account-role check and opt-out tests, publish the website after approval, and record the first observed date here. At campaign close, retain the aggregate and review removal of the campaign's hashed visit markers. No external outreach has been sent.
