import {defineConfig} from '@playwright/test';
const port=process.env.E2E_PORT||'4175';
export default defineConfig({
  testDir:'./tests',testMatch:'**/*.spec.ts',workers:1,fullyParallel:false,
  timeout:90000,reporter:'list',
  use:{baseURL:'http://127.0.0.1:'+port,viewport:{width:1280,height:900},
    launchOptions:process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:undefined,
    trace:'retain-on-failure',screenshot:'only-on-failure'},
  webServer:{command:'node --import tsx tests/browser-server.ts',url:'http://127.0.0.1:'+port+'/api/health',reuseExistingServer:false,timeout:30000}
});
