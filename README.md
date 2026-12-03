# CleanStreet

CleanStreet lets residents report civic issues, follow their progress, vote, and comment. Volunteers work on assigned issues, and administrators manage users, review activity, and download PDF reports. The frontend uses React and Vite. The API uses Express, MongoDB through Mongoose, JWT authentication, and Cloudinary for issue images.

## Local setup

Use Node.js 22 or 24 and start a local MongoDB instance or create a development database in MongoDB Atlas. Copy both supplied `.env.example` files to `.env` in their respective directories. Generate a local JWT secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.

| Location | Variable | Purpose |
|---|---|---|
| Backend | `MONGO_URI` | MongoDB connection string. Use a dedicated database user and keep TLS enabled for hosted MongoDB. |
| Backend | `JWT_SECRET` | Required signing secret with at least 32 characters. |
| Backend | `MONGO_DB` | Database name. The default is `civix` for compatibility with existing data. Use a distinct database for each environment. |
| Backend | `PORT` | Local API port, defaulting to 4000. Render supplies this automatically. |
| Backend | `FRONTEND_ORIGIN` | Comma-separated list of exact browser origins allowed to call the API. |
| Backend | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Required for issue image uploads. |
| Frontend | `VITE_API_URL` | API origin, for example `http://localhost:4000`. When omitted during Vite development, the local proxy forwards API requests to port 4000. |

In one terminal, run the API.

```sh
cd Backend
npm ci
npm run dev
```

In another terminal, run the frontend and open Vite's displayed URL.

```sh
cd Frontend
npm ci
npm run dev
```

Public registration creates a standard user. To provision the first administrator, run `npm run promote-admin -- username` from `Backend` against the intended database. Administrators can then assign volunteer roles in the UI.

## Build, test, and deploy

Run `npm run build` and `npm run preview` in `Frontend` to check the production bundle. Run `npm test` in `Backend` with `TEST_MONGO_URI` pointing to a disposable local MongoDB server. The tests create and clean up an isolated test database.

- Apply the included [Render Blueprint](https://render.com/docs/infrastructure-as-code) for a new API service. For an existing service, use `Backend` as the root, `npm ci` as the build command, `npm start` as the start command, and `/health` as the readiness check. Select Node.js 22 or 24 and configure the backend environment variables in Render.
- Use `Frontend` for the [Vercel Vite project](https://vercel.com/docs/frameworks/frontend/vite). Set `VITE_API_URL` to the API's HTTPS origin before the build and publish `dist`. The included rewrite supports direct visits and refreshes on client routes.
- If `/health` is unavailable, check the Render startup logs, MongoDB access rules, and environment settings. If only browser requests fail, compare the browser's origin with `FRONTEND_ORIGIN` and check the build-time `VITE_API_URL`.

The older Git history contains a tracked backend environment file. Rotate the MongoDB credential, JWT signing key, and Cloudinary API credentials used by any affected service.

## API routes

- `GET /health` checks MongoDB connectivity.
- `/api/auth` handles registration, login, and profile operations.
- `/api/issues` handles issue reports, lifecycle, votes, and comments.
- `/api/admin/users` and `/api/admin-logs` support administration.
- `GET /api/admin/reports/download-report` returns a PDF to an authenticated administrator.
