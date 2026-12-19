# @Translate in Slack: one-time setup

@Translate is a second Slack app with its own bot user. That makes it a real tag that shows up in Slack's autocomplete. It only translates (Spanish to English, English to Spanish). @Eve only answers.

1. Go to https://api.slack.com/apps and choose **Create New App**, then **From scratch**. Name it `Translate` and pick the workspace.
2. **OAuth & Permissions**, under Bot Token Scopes, add:
   - `app_mentions:read`
   - `chat:write`
   - `channels:history` and `groups:history` (needed so "@Translate" alone can read the message above it)
3. **Install to Workspace**, then copy the **Bot User OAuth Token** (it starts with `xoxb-`).
4. **Basic Information**: copy the **Signing Secret**.
5. In Vercel (project stayboard), add both values, then redeploy:
   - `SLACK_TRANSLATE_BOT_TOKEN` = the xoxb- token
   - `SLACK_TRANSLATE_SIGNING_SECRET` = the signing secret
6. Back in the Slack app, under **Event Subscriptions**, turn it on and set the Request URL to `https://lighthouse-stay.vercel.app/api/slack/translate`. Slack should show "Verified". Under **Subscribe to bot events**, add `app_mention`, then save and reinstall if Slack asks.
7. Optional: under **Basic Information**, give it an icon (a globe works well).
8. In every channel the team writes in, type `/invite @Translate`.

Check: in any channel, post `Ya terminé el 401 @Translate`. The English should appear in the thread within a few seconds. Settings, then System check, shows "@Translate in Slack" as ready once both env vars are set.
