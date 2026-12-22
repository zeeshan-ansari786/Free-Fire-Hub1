import app from "./app";

// Serverless entry: export the Express app only. The long-lived HTTP server,
// tournament scheduler, migrations and seeds stay out of request handling.
export default app;
