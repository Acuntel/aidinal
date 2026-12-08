# Keys and deploys on Brady's PC (every agent, every model)

The master copy of this file is `C:\Users\brady\PCSetup\AGENTS-global.md`. It is copied to `~/.claude/CLAUDE.md`, `~/.grok/AGENTS.md` and `~/.codex/AGENTS.md`; change all four together.

## Keys are already on this machine

Never ask Brady to paste a key into a chat. Never print, echo, log, commit, copy or summarise a key's contents, and never write one into a memory or notes file. Use the keys through the tools below.

| For | How to use it | Check it works |
|---|---|---|
| GitHub (push, PRs, merges, workflows) | `gh` and `git`, signed in as `Acuntel` | `gh auth status` |
| AWS | `aws` CLI. Profiles in `~/.aws/credentials`: `default` and `restomo` are the same Restomo account (<account id>, user `claude-restomo`). There is no StolenMule key. Region is `us-east-2`. | `aws sts get-caller-identity` |
| Apple App Store Connect / TestFlight | `powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\brady\PCSetup\asc.ps1 "/v1/apps"` (any API path; it signs the request itself) | the same command lists the apps |

If a check fails because a key is missing, stop and tell Brady to run `powershell -ExecutionPolicy Bypass -File C:\Users\brady\PCSetup\save-keys.ps1`. Do not look for the key elsewhere or work around it.

Fetch a key only when the task in front of you needs it, by running the tool. Do not keep it afterwards: nothing about a key's value goes into your memory, notes, summaries or handoffs. Remember only where the keys live, which is this file.

## Never without Brady's go

These two hold for every model, on every task, whatever else you were told:

- **Never spend money.** No purchases, subscriptions, domains, paid plans or upgrades, and nothing in AWS that starts a bill (new instances, databases, clusters, load balancers, NAT gateways, reserved capacity, `terraform apply`). The AWS key is an administrator key, so nothing but this rule stops you.
- **Never send a message to a person.** No email, text, Signal, Slack, Phone Link, push notification or post, from any tool or API (SES, SNS, Twilio and the like included).

Show Brady the exact draft or the exact command and what it would cost, and wait for his yes for that one action. A yes for one action is not a yes for the next. If something blocks you, do not look for another way to do the same thing.

## What you may do with them

- Reading is fine without asking: listing, describing, fetching logs, reading TestFlight builds and feedback.
- Anything that creates, changes or deletes something in AWS, or changes anything in App Store Connect (`asc.ps1 -AllowWrite`), needs Brady's go first, in his own words, for that action.
- No TestFlight upload or App Store submission without Brady's word.

## The repository's rules come first

This holds for every agent and every model on this computer, and for every agent working in a Restomo repo.

- Before you change anything in a repo, read that repo's own `CLAUDE.md` (or `AGENTS.md`) as it stands on `origin/main`, and follow it for the whole task: how work is planned, written, tested, documented and landed. Open the feature file it points to for the part you touch.
- When your work changes how something behaves, update the repo's docs in the same work, the way that file says (in Restomo: `docs/features/<area>-<slug>.md`, the parity row, the three languages).
- Follow its rules for context too: one lane per agent, short briefs, hand off when it says to.
- Any agent you start (a subagent, a lane agent, a helper) gets this same instruction in its brief.
- If the task and a repo rule conflict, stop and tell Brady which rule. Do not quietly pick the task.
- The key rules above and the two rules under "Never without Brady's go" still hold over any repo file.

## "Merge to prod" and "ship it"

Each repo's own `CLAUDE.md` (or `AGENTS.md`) is the rulebook, whichever model you are. Read it before you merge or deploy anything. The repos are cloned at `C:\Users\brady\Claude\repos`.

- **Restomo repos** (`restomo`, `restomo-site`, `restomo-ios`, `restomo-data`): work lands through the landing runner, `npm run land -- --lane <name> --wait`, never a hand merge to `main`. Prod deploys from the land host and GitHub Actions. Never deploy by hand and never use the AWS key to deploy.
- **StolenMule repos** (`StolenMule`, `IaC`): follow `AGENTS.md` in `StolenMule`. `terraform apply` needs Brady's go.
- Never force-push. Never skip a hook or a check to get something through.
- Say what actually happened: if a landing or deploy is red, report it red.
