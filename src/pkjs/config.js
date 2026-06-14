// Clay configuration layout.
//
// One shared SESAME Web API key, plus up to 5 lock slots (name / device UUID /
// secret key). Empty slots (no UUID or no secret) are ignored. None of these
// values are sent to the watch beyond the lock names; secrets stay in pkjs
// localStorage.

var MAX_LOCKS = 5;

function lockSection(i) {
  var n = i + 1;
  return {
    type: 'section',
    items: [
      {
        type: 'heading',
        defaultValue: 'Lock ' + n
      },
      {
        type: 'input',
        messageKey: 'name' + i,
        label: 'Name',
        attributes: { placeholder: 'e.g. Front Door' }
      },
      {
        type: 'input',
        messageKey: 'uuid' + i,
        label: 'Device UUID',
        attributes: {
          placeholder: 'sesame device uuid',
          maxlength: 36,
          pattern: '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
        }
      },
      {
        type: 'input',
        messageKey: 'secret' + i,
        label: 'Secret Key (hex)',
        attributes: {
          placeholder: '32 hex chars',
          maxlength: 32,
          pattern: '[0-9a-fA-F]{32}',
          type: 'password'
        }
      }
    ]
  };
}

var config = [
  {
    type: 'heading',
    defaultValue: 'Hirake Goma'
  },
  {
    type: 'text',
    defaultValue: 'SESAME (Candy House) credentials. The API key is shared across all locks; each lock needs its own UUID and secret key. Leave a slot blank to skip it. Note: lock names are shown on the watch using its built-in font, which supports Latin letters and numbers — characters from other scripts may not display.'
  },
  {
    type: 'section',
    items: [
      {
        type: 'input',
        messageKey: 'apiKey',
        label: 'API Key (shared)',
        attributes: { placeholder: 'x-api-key', type: 'password' }
      },
      {
        type: 'toggle',
        messageKey: 'showSecrets',
        label: 'Show API key & secrets',
        defaultValue: false
      }
    ]
  },
  {
    type: 'section',
    items: [
      {
        type: 'heading',
        defaultValue: 'Security'
      },
      {
        type: 'toggle',
        messageKey: 'pinRequired',
        label: 'Require PIN',
        defaultValue: false
      },
      {
        type: 'text',
        id: 'pinHelp',
        defaultValue: 'When on, you must enter this 4-digit PIN on the watch to unlock the app each time it opens. Re-enter the PIN below every time you save settings.'
      },
      {
        type: 'input',
        messageKey: 'pin',
        label: 'PIN (4 digits)',
        attributes: {
          type: 'tel',
          maxlength: 4,
          pattern: '[0-9]{4}',
          placeholder: '4 digits'
        }
      }
    ]
  }
];

for (var i = 0; i < MAX_LOCKS; i++) {
  config.push(lockSection(i));
}

config.push({
  type: 'submit',
  defaultValue: 'Save'
});

module.exports = config;
