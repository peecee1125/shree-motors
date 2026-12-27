const STRINGS = {
  appName: ['Shree Motors', 'श्री मोटर्स'],
  addBill: ['Add Bill', 'बिल जोड़ें'],
  findBills: ['Find Bills', 'बिल खोजें'],
  carNumber: ['Car number', 'गाड़ी नंबर'],
  carNumberHint: ['Example: MH12AB1234', 'उदाहरण: MH12AB1234'],
  billPhotos: ['Bill photos', 'बिल की फ़ोटो'],
  takePhoto: ['Take photo', 'फ़ोटो खींचें'],
  takeNextPhoto: ['Next page', 'अगला पेज'],
  chooseGallery: ['From gallery', 'गैलरी से'],
  remove: ['Remove', 'हटाएँ'],
  pageN: ['Page {n}', 'पेज {n}'],
  billDateEmptyToday: ['Bill date (empty = today)', 'बिल की तारीख (खाली = आज)'],
  datePlaceholder: ['dd/mm/yyyy', 'दिन/महीना/साल'],
  saveBill: ['Save Bill', 'बिल सेव करें'],
  saving: ['Saving… please wait', 'सेव हो रहा है… रुकिए'],
  searchLabel: ['Car number or last 4 digits', 'गाड़ी नंबर या आख़िरी 4 अंक'],
  search: ['Search', 'खोजें'],
  noResults: ['No bills found for {q}', '{q} के लिए कोई बिल नहीं मिला'],
  carsFound: ['Cars found', 'मिली गाड़ियाँ'],
  recentBills: ['Recently added', 'हाल ही में जोड़े गए'],
  billsCount: ['{n} bill(s)', '{n} बिल'],
  pagesCount: ['{n} page(s)', '{n} पेज'],
  lastBill: ['Last bill: {d}', 'आख़िरी बिल: {d}'],
  billDate: ['Bill date', 'बिल की तारीख'],
  uploadedOn: ['Uploaded', 'अपलोड'],
  allBillsFor: ['All bills: {reg}', 'सभी बिल: {reg}'],
  addBillFor: ['Add bill for {reg}', '{reg} का बिल जोड़ें'],
  tapToZoom: ['Tap a photo to see it full size.', 'बड़ा देखने के लिए फ़ोटो पर टैप करें।'],
  changeNumber: ['Change car number', 'गाड़ी नंबर बदलें'],
  newCarNumber: ['Correct car number', 'सही गाड़ी नंबर'],
  saveChange: ['Save change', 'बदलाव सेव करें'],
  deleteBill: ['Delete bill', 'बिल हटाएँ'],
  deleteQuestion: ['Delete this bill?', 'क्या यह बिल हटाना है?'],
  deleteExplain: ['It will no longer show in search.', 'यह बिल खोज में नहीं दिखेगा।'],
  yesDelete: ['Yes, delete', 'हाँ, हटाएँ'],
  cancel: ['Cancel', 'रद्द करें'],
  back: ['Back', 'वापस'],
  home: ['Home', 'होम'],
  signIn: ['Sign in', 'लॉग इन करें'],
  password: ['Password', 'पासवर्ड'],
  showPassword: ['Show password', 'पासवर्ड दिखाएँ'],
  signOut: ['Sign out', 'लॉग आउट'],
  otherLang: ['हिंदी', 'English'],
  notFound: ['Not found', 'नहीं मिला'],
  menu: ['Menu', 'मेन्यू'],
  homeHello: ['What would you like to do?', 'आप क्या करना चाहते हैं?'],
  addBillSub: ['Take a photo of a new bill', 'नए बिल की फ़ोटो लें'],
  findBillsSub: ['Search old bills by car number', 'गाड़ी नंबर से पुराने बिल देखें'],
  backupAndAccount: ['Backup & sign out', 'बैकअप और लॉग आउट'],
  carBills: ['Car bills', 'गाड़ी के बिल'],
  bill: ['Bill', 'बिल'],
  pages: ['Pages', 'पेज'],
  changeNumberShort: ['Change number', 'नंबर बदलें'],
  clearDate: ['Clear date', 'तारीख हटाएँ'],
  signOutHelp: ['Only sign out if someone else will use this phone. You will need the password to sign in again.', 'सिर्फ़ तभी लॉग आउट करें जब यह फ़ोन कोई और इस्तेमाल करेगा। फिर से लॉग इन के लिए पासवर्ड चाहिए होगा।'],
  signOutQuestion: ['Sign out of this phone?', 'इस फ़ोन से लॉग आउट करें?'],
  signOutExplain: ['You will need the workshop password to sign in again.', 'फिर से लॉग इन करने के लिए वर्कशॉप का पासवर्ड चाहिए होगा।'],
  yesSignOut: ['Yes, sign out', 'हाँ, लॉग आउट करें'],
  draftRestored: ['Your unsaved bill is still here. Check it and press Save.', 'आपका बिना सेव किया बिल यहीं है। देखें और सेव दबाएँ।'],
  preparing: ['Getting photo ready…', 'फ़ोटो तैयार हो रही है…'],
  savedOffline: ['No internet. The bill is kept on this phone and will upload by itself when internet is back.', 'इंटरनेट नहीं है। बिल इस फ़ोन में रखा है, इंटरनेट आने पर अपने आप अपलोड होगा।'],
  outboxWaiting: ['{n} bill(s) waiting for internet to upload.', '{n} बिल इंटरनेट का इंतज़ार कर रहे हैं।'],
  outboxUploading: ['Uploading {n} saved bill(s)…', '{n} रखे हुए बिल अपलोड हो रहे हैं…'],
  outboxFailed: ['The bill for {reg} could not be uploaded. Please add it again.', '{reg} का बिल अपलोड नहीं हो सका। कृपया फिर से जोड़ें।'],
  ok: ['OK', 'ठीक है'],
  outboxDone: ['Saved bills uploaded ✔', 'रखे हुए बिल अपलोड हो गए ✔'],
  close: ['✕ Close', '✕ बंद करें'],
  prevPage: ['‹ Previous', '‹ पिछला'],
  nextPage: ['Next ›', 'अगला ›'],
  pageOf: ['Page {n} of {total}', 'पेज {n} / {total}'],
  zoomHelp: ['Pinch with two fingers to zoom.', 'बड़ा करने के लिए दो उंगलियों से फैलाएँ।'],
  dupQuestion: ['This car already has a bill for this date.', 'इस गाड़ी का इस तारीख का बिल पहले से है।'],
  dupExplain: ['Save this one too?', 'क्या यह भी सेव करना है?'],
  saveAnyway: ['Yes, save it', 'हाँ, सेव करें'],
  backup: ['Backup', 'बैकअप'],
  backupNow: ['Back up now', 'अभी बैकअप लें'],
  backupHelp: ['A backup is made automatically every night. You can also make one now.', 'हर रात अपने आप बैकअप बनता है। आप अभी भी बना सकते हैं।'],
  lastBackups: ['Latest backups', 'हाल के बैकअप'],
  noBackups: ['No backups yet.', 'अभी कोई बैकअप नहीं है।'],
  restoreHelp: ['To restore a backup, ask the person who set up the app.', 'बैकअप वापस लाने के लिए ऐप सेट करने वाले व्यक्ति से कहें।'],
  backupKind_auto: ['Automatic', 'अपने आप'],
  backupKind_manual: ['Manual', 'हाथ से'],
  'backupKind_before-restore': ['Before restore', 'रिस्टोर से पहले'],
  passkeys: ['Passkeys', 'पासकी'],
  passkeySignIn: ['Sign in with passkey', 'पासकी से लॉग इन करें'],
  passkeySignInSub: ['Use fingerprint, Face ID or the phone lock', 'फ़िंगरप्रिंट, फ़ेस आईडी या फ़ोन लॉक से'],
  orPassword: ['or use the password', 'या पासवर्ड से'],
  passkeyWaiting: ['Follow the steps on the screen…', 'स्क्रीन पर दिए गए कदम पूरे करें…'],
  passkeysHelp: ['With a passkey, a phone signs in with fingerprint or Face ID. No need to type the password.', 'पासकी से फ़ोन फ़िंगरप्रिंट या फ़ेस आईडी से लॉग इन करता है। पासवर्ड लिखने की ज़रूरत नहीं।'],
  managePasskeys: ['Manage passkeys', 'पासकी संभालें'],
  addPasskey: ['Add passkey for this phone', 'इस फ़ोन के लिए पासकी जोड़ें'],
  phoneName: ['Name for this phone', 'इस फ़ोन का नाम'],
  phoneNameHint: ['Example: Workshop iPhone', 'उदाहरण: वर्कशॉप आईफ़ोन'],
  confirmPassword: ['Workshop password (to confirm)', 'वर्कशॉप का पासवर्ड (पुष्टि के लिए)'],
  passkeyList: ['Phones with a passkey', 'पासकी वाले फ़ोन'],
  noPasskeys: ['No passkeys yet.', 'अभी कोई पासकी नहीं है।'],
  thisPhone: ['This phone', 'यह फ़ोन'],
  addedOn: ['Added {d}', 'जोड़ी गई: {d}'],
  lastUsedOn: ['Last used {d}', 'आख़िरी बार: {d}'],
  neverUsed: ['Not used yet', 'अभी इस्तेमाल नहीं हुई'],
  removePasskeyQuestion: ['Remove passkey for “{name}”?', '“{name}” की पासकी हटाएँ?'],
  removePasskeyExplain: ['That phone will be signed out. It can still sign in with the password.', 'वह फ़ोन लॉग आउट हो जाएगा। वह पासवर्ड से फिर लॉग इन कर सकता है।'],
  removePasskeyThisPhone: ['This is the phone you are using. You will be signed out now.', 'यह वही फ़ोन है जो आप चला रहे हैं। आप अभी लॉग आउट हो जाएँगे।'],
  yesRemove: ['Yes, remove', 'हाँ, हटाएँ'],
  passkeyUnsupported: ['Passkeys only work on the app’s secure (https) address, on a phone with a screen lock.', 'पासकी सिर्फ़ ऐप के सुरक्षित (https) पते पर, स्क्रीन लॉक वाले फ़ोन पर चलती है।'],
  phoneN: ['Phone {n}', 'फ़ोन {n}'],
  msg_passkey_added: ['Passkey added ✔ Next time, sign in with fingerprint or Face ID.', 'पासकी जुड़ गई ✔ अगली बार फ़िंगरप्रिंट या फ़ेस आईडी से लॉग इन करें।'],
  msg_passkey_removed: ['Passkey removed.', 'पासकी हटा दी गई।'],
  msg_saved: ['Bill saved ✔', 'बिल सेव हो गया ✔'],
  msg_updated: ['Car number changed ✔', 'गाड़ी नंबर बदल गया ✔'],
  msg_deleted: ['Bill deleted', 'बिल हटा दिया गया'],
  msg_signed_out: ['Signed out.', 'लॉग आउट हो गया।'],
  msg_backup_done: ['Backup done ✔', 'बैकअप हो गया ✔'],
  err_password: ['Wrong password. Try again.', 'गलत पासवर्ड। फिर से कोशिश करें।'],
  err_locked: ['Too many tries. Wait 15 minutes.', 'बहुत ज़्यादा कोशिशें। 15 मिनट रुकें।'],
  err_reg: ['Please type a correct car number.', 'सही गाड़ी नंबर लिखें।'],
  err_photo: ['Please add at least one photo of the bill.', 'बिल की कम से कम एक फ़ोटो जोड़ें।'],
  err_photo_type: ['Only photos can be uploaded.', 'सिर्फ़ फ़ोटो ही अपलोड हो सकती है।'],
  err_photo_size: ['A photo is too large.', 'एक फ़ोटो बहुत बड़ी है।'],
  err_photo_count: ['Too many photos for one bill.', 'एक बिल के लिए बहुत ज़्यादा फ़ोटो।'],
  err_date: ['Bill date is not correct.', 'बिल की तारीख सही नहीं है।'],
  err_short: ['Type at least 4 letters or digits.', 'कम से कम 4 अक्षर या अंक लिखें।'],
  err_timeout: ['Upload is taking too long. Check internet and press Save again.', 'अपलोड में बहुत समय लग रहा है। इंटरनेट देखें और फिर से सेव दबाएँ।'],
  err_backup: ['Backup failed. Please tell the person who set up the app.', 'बैकअप नहीं हुआ। ऐप सेट करने वाले व्यक्ति को बताएँ।'],
  err_passkey: ['Passkey sign-in did not work. Try again, or use the password.', 'पासकी से लॉग इन नहीं हुआ। फिर से कोशिश करें या पासवर्ड इस्तेमाल करें।'],
  err_passkey_unknown: ['This phone’s passkey was removed. Sign in with the password.', 'इस फ़ोन की पासकी हटा दी गई है। पासवर्ड से लॉग इन करें।'],
  err_passkey_add: ['Could not add the passkey. Please try again.', 'पासकी नहीं जुड़ी। फिर से कोशिश करें।'],
  err_passkey_exists: ['This phone already has a passkey.', 'इस फ़ोन में पहले से पासकी है।'],
  err_network: ['Could not save. Check internet and try again.', 'सेव नहीं हुआ। इंटरनेट देखें और फिर से कोशिश करें।'],
};

export const LANGS = ['en', 'hi'];

export function translator(lang) {
  const idx = lang === 'hi' ? 1 : 0;
  return (key, vars = {}) => {
    const entry = STRINGS[key];
    if (!entry) return key;
    return entry[idx].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
  };
}

export const hasKey = (key) => Object.hasOwn(STRINGS, key);

// Strings the browser script needs, embedded into the Add Bill page.
export function clientStrings(t) {
  return Object.fromEntries(
    ['remove', 'pageN', 'takePhoto', 'takeNextPhoto', 'saving', 'saveBill', 'err_photo', 'err_reg', 'err_network', 'err_photo_count', 'err_photo_type', 'err_photo_size', 'err_date',
      'err_timeout', 'datePlaceholder', 'draftRestored', 'preparing', 'savedOffline']
      .map((k) => [k, t(k, { n: '{n}' })])
  );
}

// Strings for the script that runs on every page (uploads saved while offline).
export function commonStrings(t) {
  return Object.fromEntries(['outboxWaiting', 'outboxUploading', 'outboxDone', 'outboxFailed', 'ok'].map((k) => [k, t(k, { n: '{n}', reg: '{reg}' })]));
}

// Strings for the passkey script (login and passkeys pages).
export function passkeyStrings(t) {
  return Object.fromEntries(['passkeyWaiting', 'passkeySignIn', 'addPasskey', 'err_passkey', 'err_passkey_unknown', 'err_passkey_add',
    'err_passkey_exists', 'err_password', 'err_locked', 'err_network'].map((k) => [k, t(k)]));
}
