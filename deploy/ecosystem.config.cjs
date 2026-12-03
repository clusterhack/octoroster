// PM2 app config for Octoroster: process-manager option B.
//
// Use this OR systemd (deploy/octoroster.service), never both: two managers
// would start two servers on the same port. See README.md, "Run the server".
//
// Run everything as the service account, so PM2's state lives in
// /home/octoroster/.pm2:
//   sudo -u octoroster -H pm2 start deploy/ecosystem.config.cjs
//   sudo -u octoroster -H pm2 save
//   sudo pm2 startup systemd -u octoroster --hp /home/octoroster
//
// .cjs because package.json sets "type": "module" and PM2 loads this file
// with require().
//
// Values to edit if your VM differs from the README's layout:
//   cwd           the git clone; .env is read from here
//   interpreter   NodeSource's global Node 26 (no nvm)

module.exports = {
  apps: [
    {
      name: "octoroster",
      cwd: "/home/octoroster/octoroster",
      script: "dist/server.js",
      interpreter: "/usr/bin/node",
      node_args: "--env-file=.env",

      // One process: the nonce and link checks rely on MongoDB, not memory,
      // but there is no need for more than one.
      exec_mode: "fork",
      instances: 1,

      autorestart: true,
      restart_delay: 5000,
      watch: false,

      // PM2 stops apps with SIGINT, then SIGKILL after kill_timeout. The
      // server exits by itself within 10 s (SHUTDOWN_TIMEOUT_MS in
      // src/server.ts); keep this longer than that.
      kill_timeout: 15000,
    },
  ],
};
