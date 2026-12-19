.PHONY: init up down logs build test lint dev-db create-user smoke mobile-test mobile-apk dart-models
init:            ## first-time setup: folders + .env
	mkdir -p data/postgres data/files data/caddy data/backups
	test -f .env || cp .env.example .env
	@echo "Edit .env (POSTGRES_PASSWORD, HOMEHUB_SECRET_KEY) then: make up"
up:              ## start everything
	docker compose up -d --build
down:
	docker compose down
logs:
	docker compose logs -f --tail=100
create-user:     ## make create-user  (interactive)
	docker compose exec api node dist/cli.js create-user
test:
	npm test
lint:
	npm run lint
build:
	npm run build
dev-db:          ## Postgres only, for `npm run dev:api`
	docker compose up -d db
smoke:           ## API smoke test against the running stack (BASE/EMAIL/PASSWORD env vars)
	npm run smoke
mobile-test:     ## Android app: flutter analyze + flutter test
	cd apps/mobile && flutter pub get && flutter analyze && flutter test
mobile-apk:      ## Android app: release APK (signed with android/key.properties if present, else the debug key)
	cd apps/mobile && flutter pub get && flutter build apk --release
	@echo "APK: apps/mobile/build/app/outputs/flutter-apk/app-release.apk"
dart-models:     ## after an API change: regenerate docs/openapi.json and apps/mobile/lib/api/models.g.dart
	npm run openapi -w apps/api
	node scripts/gen-dart-models.mjs
