# Works on Windows (cmd or Git Bash) and macOS: keep the recipes to plain npm, npx and cargo calls.
PORT ?= 8080

ifeq ($(OS),Windows_NT)
  SYSTEM := Windows
else ifeq ($(shell uname -s),Darwin)
  SYSTEM := macOS
endif

.PHONY: help run build test site check-system

help:
	@echo make run    - open the pet on this computer, Windows or macOS
	@echo make build  - create the installers for this system
	@echo make test   - run the JavaScript and Rust tests
	@echo make site   - serve the demo page at http://localhost:$(PORT), change it with PORT=3000

run: check-system node_modules
	npm run dev

build: check-system node_modules
	npm run build

test: node_modules
	npm test
	cargo test --manifest-path src-tauri/Cargo.toml

site:
	npm run site
	npx --yes http-server@14 site -a localhost -p $(PORT) -c-1

node_modules:
	npm install

check-system:
ifndef SYSTEM
	$(error Desktchi runs only on Windows and macOS)
endif
	@echo Desktchi on $(SYSTEM)
