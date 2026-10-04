# Security policy

## Reporting a problem

If you find a security problem in Rewatch, please tell us privately first:

- use GitHub's private report: **Security → Report a vulnerability** on this repository, or
- write to **support@rewatch.cc** with "Security" in the subject.

Please include what you found, how to reproduce it, and what you think it allows. We will
acknowledge it within three working days, keep you posted, and credit you when it is fixed if
you wish. Please give us a reasonable chance to fix it before you share it, do not read or
change other people's data to prove a point, and do not run tests that degrade the site for
others.

## What is supported

Only the latest release is supported with fixes. The version is shown at the foot of every
page and on `/v1/health`.

## How the site protects people

The design notes are in [ARCHITECTURE.md](ARCHITECTURE.md) (authentication, sessions, CSRF,
privacy checks, rate limits). Secrets are never committed: configuration comes from the
environment ([ENVIRONMENT.md](ENVIRONMENT.md)).
