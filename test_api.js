process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const axios = require('axios');
const apiKey = '4DX2wYNsxaHFP9ioGec6l5ViW2Sxk0vZASZ7yleE1fm5Q51u0IiVml9yii1bNQpw6bvHgTzifFvlEtGWNwFirdpnmorjdO4AfWAuWwCmmJe10ImY';

async function test(account) {
  const h = { 
    'Authorization': 'Bearer ' + apiKey, 
    'X-4me-Account': account, 
    'Content-Type': 'application/json',
    'Accept': 'application/json'
  };

  const urls = [
    'https://selfservice-it.4metest.dgpays.com/requests.json'
  ];

  for (const url of urls) {
    try {
      const res = await axios.get(url, { headers: h, timeout: 5000, maxRedirects: 0 });
      console.log('SUCCESS [' + account + '] ' + url + ' => ' + res.status);
    } catch(e) {
      if(e.response) {
        console.log('FAIL [' + account + '] ' + url + ' => ' + e.response.status + ' ' + JSON.stringify(e.response.data));
      } else {
        console.log('ERR [' + account + '] ' + url + ' => ' + e.message);
      }
    }
  }
}

async function run() {
  await test('selfservice-it');
  await test('DGPAYS');
  await test('dgpays');
  await test('DGPAYS-IT');
}
run();
