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
      },
      {
        type: 'toggle',
        messageKey: 'showSecret' + i,
        label: 'Show secret key',
        defaultValue: false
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
    // Hidden by customClay unless the saved settings can no longer be decrypted.
    type: 'text',
    id: 'resetNotice',
    defaultValue: '<b>Please enter your keys again.</b><br>To keep your door safe, your keys are stored only on this phone, encrypted for your Pebble account and this installation. No copy is kept anywhere else. Signing in to a different Pebble account, or installing the app a different way, makes the old data unreadable, even to this app. Your lock itself is not affected.'
  },
  {
    type: 'text',
    defaultValue: 'SESAME (Candy House) credentials. The API key is shared across all locks; each lock needs its own UUID and secret key. Leave a slot blank to skip it. Note: lock names are shown on the watch using its built-in font, which supports Latin letters and numbers — characters from other scripts may not display.'
  },
  {
    // The URL is plain text here: following a normal link would leave this page
    // and lose anything already typed. customClay makes it tappable when the
    // Pebble app can open it in the browser instead.
    type: 'text',
    defaultValue: '<b>Where to get these values:</b> in a browser, open <b id="bizUrl">https://biz.candyhouse.co/biz/developer</b> and log in with your SESAME app account. The API key is at the top; under "Demo", select your lock to see its device UUID and secret key. If you re-register a lock, copy both again. (The share QR code in the SESAME app does not contain the secret key.)'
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
        messageKey: 'showApiKey',
        label: 'Show API key',
        defaultValue: false
      }
    ]
  },
  {
    type: 'section',
    items: [
      {
        type: 'heading',
        defaultValue: 'Display'
      },
      {
        type: 'toggle',
        messageKey: 'listIcons',
        label: 'Lock icons in list',
        description: 'Show a closed or open padlock next to each lock in the list on the watch.',
        defaultValue: true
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
        defaultValue: 'When on, you must enter this 4-digit PIN on the watch to unlock the app each time it opens. Re-enter the PIN below every time you save settings. While it is on, other watchfaces and apps cannot see or lock your doors through this app\'s plugin.'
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
