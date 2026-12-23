# Security Policy

## Supported versions

Only the latest release receives security fixes.

## Reporting a vulnerability

Please do not open a public issue. Report it privately through [GitHub's private vulnerability reporting](https://github.com/balgaly/myseo/security/advisories/new). You'll get a reply within 7 days.

## What myseo does with your data

- It only reads public web pages. It never logs in to your site or changes it.
- API keys are read from environment variables and sent only to the provider they belong to.
- Scans are saved locally in `.myseo/`. Page text and screenshots are sent to Anthropic only when you set `ANTHROPIC_API_KEY` and run the AI review.
- The AI-answers check sends your questions to each provider whose key you set.
