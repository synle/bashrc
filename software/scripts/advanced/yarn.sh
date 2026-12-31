#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash

exit_if_game_system

# install yarn - JavaScript package manager (https://yarnpkg.com)

printf '%s\n' '> Installing yarn'
npm_install_global yarn
