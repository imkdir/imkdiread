require("dotenv").config();
const { startServer } = require("./app");

startServer({
  development: process.env.npm_lifecycle_event === "dev" &&
    process.env.NODE_ENV !== "production",
});
