// Clay configuration layout. These fields are stored in pkjs localStorage and
// are NEVER sent to the watch (they are secrets / device identifiers).
module.exports = [
  {
    type: 'heading',
    defaultValue: 'Hirake Goma'
  },
  {
    type: 'text',
    defaultValue: 'SESAME (Candy House) credentials. Get these from the SESAME app / Web API portal.'
  },
  {
    type: 'section',
    items: [
      {
        type: 'input',
        messageKey: 'apiKey',
        label: 'API Key',
        attributes: { placeholder: 'x-api-key' }
      },
      {
        type: 'input',
        messageKey: 'deviceUUID',
        label: 'Device UUID',
        attributes: { placeholder: 'sesame device uuid' }
      },
      {
        type: 'input',
        messageKey: 'secretKey',
        label: 'Secret Key (hex)',
        attributes: { placeholder: '32 hex chars' }
      }
    ]
  },
  {
    type: 'submit',
    defaultValue: 'Save'
  }
];
