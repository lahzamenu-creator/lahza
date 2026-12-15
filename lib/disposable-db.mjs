// Strict guard for destructive local tests and fixtures. Never use for production migration.
// A named isolated test database plus exact loopback host/port/roles are mandatory.
const expected={ADMIN_DATABASE_URL:'local_owner',APP_DATABASE_URL:'local_app',PLATFORM_DATABASE_URL:'local_platform',OWNER_DATABASE_URL:'local_onboarding'};
export function requireDisposableDb(env=process.env,names=['ADMIN_DATABASE_URL','APP_DATABASE_URL']) {
  if(env.LAHZA_ENV!=='local')throw new Error('Destructive tests require LAHZA_ENV=local');
  if(env.PGOPTIONS || env.PGSERVICE || env.PGSERVICEFILE || env.PGHOSTADDR)throw new Error('Postgres connection overrides are not allowed in local destructive tests');
  for(const name of names){
    const role=expected[name];if(!role)throw new Error('Unknown database connection');
    let u;try{u=new URL(env[name])}catch{throw new Error(`${name} must target the disposable local database`)}
    if(!['postgres:','postgresql:'].includes(u.protocol)||u.hostname!=='127.0.0.1'||u.port!=='55439'||u.username!==role||u.password||u.pathname!=='/lahza_disposable_test'||u.search||u.hash)throw new Error(`${name} must target the disposable local database with the dedicated role`);
  }
}
