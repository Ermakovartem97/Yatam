# Yatam

[Русский](README.md) · [Try Yatam](https://yatam.vercel.app/about.html?lang=en) · [Contributing](CONTRIBUTING.md) · [AGPL-3.0-only](LICENSE)

Yatam is a modular workspace for small teams. Track projects and tasks, discuss work, write documents and manage ideas and finances. Ask an AI agent for a plan inside a task, review its suggestions and choose which steps become subtasks. You can turn off modules you don't need. The interface supports English and Russian.

![Example project board with sample data in Russian](docs/screenshots/tasks.jpg)

## From a plan to a task list

Imagine your team is launching a website. The domain is already connected. You still need to test the contact form and set up analytics.

1. Create a task called “Launch the website” and describe what is already done.
2. If you have an agent connected, ask the assistant for a subtask plan. Review the prompt before sending it. Your model provider may charge for the request.
3. Select only the steps you still need, add them as subtasks and discuss them with your team.

You can also use the board without AI. [Release notes](CHANGELOG.md) and the [roadmap](docs/ROADMAP.md) are in Russian.

## Run locally

Use Node.js 24 and npm.

```sh
git clone https://github.com/Ermakovartem97/Yatam.git
cd Yatam
npm ci
npm run build
npm start
```

Open [localhost](http://127.0.0.1:4173/). The local server binds to loopback and uses one test account and a local SQLite database. Keep it private. A team deployment needs authentication and persistent storage. See [Vercel setup in Russian](README.md#развёртывание-на-vercel). Run `npm test` before submitting changes.

## License and source

Copyright © 2026 Artem Ermakov and Yatam contributors. Yatam, including Yatam Connect, is free software under the [GNU Affero General Public License, version 3 only](LICENSE), without warranty to the extent permitted by law. Commercial use, modification and redistribution are permitted under its terms.

If you modify Yatam and users interact with it remotely, prominently offer those users free access to the complete corresponding source of your running version, including build and installation scripts (§13). Preserve license, copyright and warranty notices and identify modifications and dates. See §6 for binary distribution.

Vercel builds use GitHub repository metadata and the deployment commit. For custom builds set `YATAM_SOURCE_REPO` (GitHub `owner/repo`) and `YATAM_SOURCE_SHA` (40 hex characters) before building. Without a revision the links use main. Adapt the links for other hosts. Verify access without sign-in and ensure the source matches the deployed version. Never include credentials or user data.

Third-party components retain their own licenses. [Provider icons](ui/core/provider-icons.js) include the MIT notice © 2023 LobeHub. See the [npm lockfile](package-lock.json) for declared package licenses. Preserve applicable third-party notices and license texts when shipping dependencies.

## Brand

Use the name and logo to identify Yatam accurately. No trademark rights are granted. Give public forks a distinct identity and acknowledge their origin without implying official status or endorsement. These branding guidelines do not restrict rights in the code under the AGPL.
