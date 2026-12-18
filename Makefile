.PHONY: init up down logs build test lint dev-db create-user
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
