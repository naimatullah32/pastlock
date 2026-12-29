<p align="center"><img src="docs/logo.svg" width="84" alt=""></p>
<h1 align="center">PastLock</h1>
<p align="center">Was a hacked package ever in your project?</p>
<p align="center"><a href="https://github.com/naimatullah32/pastlock/actions/workflows/test.yml"><img src="https://github.com/naimatullah32/pastlock/actions/workflows/test.yml/badge.svg" alt="tests"></a></p>

When a popular package is hacked, like axios in March 2026, the bad version is gone again after a few hours. Your lockfile gets the next update, and every scanner says that all is well. But if somebody on your team ran `npm install` in between, the thief has the keys of that laptop.

PastLock looks at every version of every lockfile in your git history, on all branches, and compares it with 238,000 packages that are known to be malicious.

![PastLock finds axios 1.14.1 in the history of a project](docs/screen.png)

## Use it

You need Node 20.12 or newer, and git.

```sh
git clone https://github.com/naimatullah32/pastlock
node pastlock/src/cli.js path/to/your/project
```

It has no dependencies, installs nothing, and sends nothing anywhere. `--json` gives you everything for a script. The exit code is 1 if something was found.

It reads `package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lock`, `poetry.lock`, `uv.lock`, `Pipfile.lock` and pinned `requirements.txt` files.

## What you see

For each find: which version, in which file, the commit that brought it in, the commit that took it out, how long that was, and the branches and tags where it still is.

Two kinds of find are kept apart, because they may be harmless:

- the package came from a private registry, so it can be your own package with the same name
- the name was reported long after you had removed it, so it can have been a good package then

## If something is found

A version in the lockfile was not always installed. Ask everybody who worked on the project between the two commits, and look at the CI runs of those days. If it was installed, treat every password, key and token on that machine as stolen, and change them from another machine.

## How well it works

| Test | Result |
| --- | --- |
| 9 public projects whose own commits say that they removed the hacked axios | found in all 9 |
| 1 project that blocked it before it came in | rightly nothing |
| 11 large projects, 15,051 versions of lockfiles, 28 million entries | no alarm |

The large ones are axios, Docusaurus, Excalidraw, Hoppscotch, memos, Mermaid, Open WebUI, Outline, Stirling PDF, Strapi and Uptime Kuma. The slowest, Strapi, took 79 seconds.

There was one surprise. A tutorial inside another well-known project pinned a Python package that was reported ten months later, in February 2026, for sending data about the computer to somebody. The tutorial still asked for it until June.

## What it can not see

- Installs without a committed lockfile
- Commits that were deleted or overwritten with a force push
- Malware that nobody has reported yet. Some old cases, like event-stream from 2018, are missing in the list too
- Anything in a shallow clone. Run `git fetch --unshallow` first, PastLock reminds you

## The list

It comes from [ossf/malicious-packages](https://github.com/ossf/malicious-packages) (Apache 2.0) and is as old as the date that PastLock prints. To make a new one:

```sh
git clone --depth 1 https://github.com/ossf/malicious-packages
python3 scripts/build-data.py malicious-packages
```

On GitHub, the workflow "new malware list" does the same with one click.

## Others

`npm audit`, [osv-scanner](https://github.com/google/osv-scanner) and most other scanners look at the lockfile of today. Use one of them as well. To search the history by hand for one package, `git log -G` works.

MIT licence.
