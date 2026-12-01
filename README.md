# WZM Lab gameplay modules

Source for selected gameplay and graphics changes developed for WZM 3.10 Lab. The modules run inside the existing Lab development environment. They depend on build-specific engine layouts and are useful as implementation references.

| Source | Purpose |
| --- | --- |
| `br-bot-weapons.js` | BR bot starter weapon selection and equip logic |
| `verdansk-bot-movement.js` | Recovery routes for idle Verdansk bots, including low roof landings |
| `local-rebirth-aircraft.js` | Deployment aircraft and viewmodel handling |
| `local-rebirth-deployment.js` | Exterior deployment cameras for Verdansk and Rebirth |
| `local-match-camera.js` | Local third-person camera |
| `graphics-preferences.js` | Graphics preferences validation and persistence |
| `texture-quality.js` | Texture quality controls |

The JavaScript runtime expects the Lab host to supply native bindings, logging, and match state. Engine offsets are specific to the tested Android build. Run `node --check gameplay/<file>.js` to check JavaScript syntax. Runtime testing requires your existing local development setup.

The MIT license applies to the source in this repository. The project is an independent community effort.
