# יחד / Yahad

ממשק משפחתי ל־WhatsApp, עם חשבון הורה, הרשאות לילדים ושמירת מידע מקומית מוצפנת.
זהו פרויקט קוד פתוח: אפשר לעבוד ישירות מהמקור ולבנות בעצמכם. קובץ התקנה מוכן הוא אפשרות נוספת.

[התקנת WAHA עם GOWS, מפת חיבורי WhatsApp והעברה מגיבוי](docs/WAHA.md)

## Start from source

Install Git and **Node.js 24.x with npm**, then:

```sh
git clone https://github.com/NehoraiHadad/yahad.git
cd yahad
npm ci --ignore-scripts
npm run typecheck
npm run build
```

On Windows, also build the private file-permission helper before running the
application or Store tests; see [development setup](docs/DEVELOPMENT.md).
A source build does not register Windows services or change firewall rules.

`npm run dev` starts a **disposable mock family** on port 4173. It replaces its
previous QA data and creates automatic test sessions. The preview currently binds
all interfaces: use an isolated development environment. It refuses real WhatsApp.
For a normal service, use the [installation guide](docs/INSTALL.md); never expose
the QA preview as a family service.

For a fresh single-family WhatsApp installation, use `npm run setup:waha` after
the build. This selects an unofficial WhatsApp integration. Finish parent setup,
stop the setup process, then run `npm run waha:start` and `npm start`.
Docker Compose is required. Keep the WAHA volume across restarts. Existing
Baileys data needs the [migration procedure](docs/WAHA.md).

## Stable updates

[Download the latest stable Windows installer](https://github.com/NehoraiHadad/yahad/releases/latest/download/Yahad.Setup.exe).
The interactive installer checks for newer stable downloads when online. Existing
Windows and Linux installations keep their update preferences and version pins.
For the one-time move to WAHA on Raspberry Pi, Linux or Windows, follow the
[upgrade instructions](docs/WAHA.md). Docker and fresh phone consent are required.

## Windows installer status

New native installs use WAHA GOWS. Start Docker Desktop in Linux container mode
and run `installer/start-waha.ps1` as administrator after installation. The
installer does not bundle Docker or the WAHA image.

The native Windows installer and updater are under active development. Build tools
are included, but isolated tests do not establish successful installation on a
family computer. Runtime startup on the ASUS test machine is still being diagnosed.
See [validation status](docs/VALIDATION.md).

To build a standalone installer, follow [the Windows build guide](installer/README.md).
It records source identities and payload hashes and bundles its runtimes; end users
do not need developer SDKs.

The current distribution is unsigned; Windows can show an unknown publisher.
Installer signing is separate from updater trust and integrity checks. Building an
unsigned installer does not disable those checks. Third-party binary redistribution
still requires the [license review](docs/DISTRIBUTION-LICENSE-REVIEW.md).

## Project map

| Directory | Purpose |
| --- | --- |
| `src/` | Server, connector, encrypted storage and application behavior |
| `web/` | Parent and child interface |
| `installer/` | Windows installer, service hosts, updater and package builders |
| `deploy/` | Self-hosted deployment and existing Linux updater |
| `scripts/` | Development, backup and release tools |
| `tests/`, `fixtures/` | Automated tests and synthetic source fixtures |
| `docs/` | Guides and architecture references |
| `landing/` | Separate landing page and static publication |
| `evidence/` | Written historical validation reports |

[Development and tests](docs/DEVELOPMENT.md) · [Documentation index](docs/README.md) ·
[Contributing](CONTRIBUTING.md) · [Architecture](docs/ARCHITECTURE.md) · [License](LICENSE)

[הגדרת חתימה והפצה יציבה ב־GitHub Actions](docs/SECURE-RELEASE.md)
