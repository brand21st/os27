// Prints a new VAPID key pair for web push. Put both in the worker's environment and the public
// key in the API's (VAPID_PUBLIC_KEY). Changing keys invalidates every existing subscription.
import webpush from "web-push";

const { publicKey, privateKey } = webpush.generateVAPIDKeys();
process.stdout.write(`VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\n`);
