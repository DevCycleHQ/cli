`dvc logout`
============

Discards any auth configuration that has been stored in the auth configuration file and the OS keychain.

* [`dvc logout`](#dvc-logout)

## `dvc logout`

Discards any auth configuration that has been stored in the auth configuration file and the OS keychain.

```
USAGE
  $ dvc logout [--config-path <value>] [--auth-path <value>] [--repo-config-path <value>] [--client-id
    <value>] [--client-secret <value>] [--project <value>] [--no-api] [--headless]

GLOBAL FLAGS
  --auth-path=<value>         Override the default location to look for an auth.yml file
  --client-id=<value>         Client ID to use for DevCycle API Authorization
  --client-secret=<value>     Client Secret to use for DevCycle API Authorization
  --config-path=<value>       Override the default location to look for the user.yml file
  --headless                  Disable all interactive flows and format output for easy parsing.
  --no-api                    Disable API-based enhancements for commands where authorization is optional. Suppresses
                              warnings about missing credentials.
  --project=<value>           Project key to use for the DevCycle API requests
  --repo-config-path=<value>  Override the default location to look for the repo config.yml file

DESCRIPTION
  Discards any auth configuration that has been stored in the auth configuration file and the OS keychain.
```

_See code: [src/commands/logout/index.ts](https://github.com/DevCycleHQ/cli/blob/v6.6.1/src/commands/logout/index.ts)_
