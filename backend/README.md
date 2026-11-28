# Room Booking API

NestJS API for the room booking system. It uses the existing local PostgreSQL database through `pg` and `pg-promise`.

## Run

```bash
npm install
npm run dev
```

The API listens on http://localhost:7001. Copy `.env.example` to `.env` and set `DATABASE_URL`, `JWT_SECRET`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`.

- Health: http://localhost:7001/api/health
- Swagger: http://localhost:7001/api/swagger-ui
