# pardner

The bot of Pardner, a self-hosted messenger for your Claude Code sessions, in development. macOS only.

The daemon runs Claude Code sessions on your Mac through the Claude Agent SDK and obeys one
owner. Its one chat is the relay chat, read by the Pardner app for macOS.

## Commands

The package provides the `pardner` command, which comes from `npm install -g pardner`. The
[setup guide](https://github.com/duqaXxX/pardner/blob/v{{VERSION}}/docs/setup.md) says which
systems this version supports. `pardner setup` takes the text copied in the app, writes the
configuration, pairs the bot and, on macOS, installs the service that starts the daemon at login;
`pardner service install` installs that service again after `pardner service uninstall`;
`pardner update` installs a newer version:

```sh
pardner setup
pardner service install
pardner update
```

`pardner relay init`, `pardner relay serve --listen <host>:<port>` and `pardner relay service install --listen
<host>:<port>` make a relay on this Mac and run it in the foreground or as a service ([setup guide](https://github.com/duqaXxX/pardner/blob/v{{VERSION}}/docs/setup/relay.md#a-relay-on-this-mac)).

## More

- Documentation and source: [github.com/duqaXxX/pardner](https://github.com/duqaXxX/pardner)
- Security model: [SECURITY.md](https://github.com/duqaXxX/pardner/blob/v{{VERSION}}/SECURITY.md)
- License: MIT
