# cost-guard

A Cloud Function that stops runaway Google Cloud costs by disabling billing for project `crag-to-all`. Storage and Hosting have no spend cap, so a script that downloads a public file in a loop can cost about $120 a day (`pack.zip` is 8 MB). Google's spend cap budgets pause only Gemini, Vertex AI, Cloud Run, and Cloud Run functions, not Storage or Hosting. Unlinking the project from its billing account stops every paid service at once.

| Signal (all on Pub/Sub topic `cost-guard`) | Reacts in | Action |
|---|---|---|
| Alert `cost-guard storage egress`: the public buckets sent over 5 GiB in an hour | minutes | disable billing |
| Alert `cost-guard hosting egress`: Hosting sent over 2 GiB in an hour | minutes | disable billing |
| Budget notification whose monthly cost reached the budget amount | hours | disable billing |

Other alerts, closed incidents, console test notifications, and messages published over an hour ago change nothing. A budget with no amount, or with an amount type other than **Specified amount**, changes nothing either and logs a warning.

An open incident notifies again every 30 minutes and budget notifications come several times a day, so skipping an hour-old message loses nothing. It keeps an old message that Pub/Sub still retries from disabling billing again after a restore. [Restore](#restore) step 3 drops the newer ones.

## What a shutdown does

The function reads the project's billing info and, if billing is on, sets its billing account to none, like **Billing → Disable billing** in the console. The project drops to the Spark plan:

| What | State | Why |
|---|---|---|
| Storage, both buckets, token URLs included | 402 or 403 | Spark has no access to any Cloud Storage bucket |
| `crag-api` (App Hosting runs on Cloud Run) | down | Spark has no paid Google Cloud services |
| `crags-for-all.web.app` (Hosting) | page loads, no data | Hosting keeps serving within Spark's free quota; the API and Storage are off |
| `roshkaclimb.ge` (v1 on Netlify) | page loads, no crags | its files come from `crag-to-all.firebasestorage.app` |
| Crags saved offline on devices | work | stored in the browser |
| Firebase Auth, MongoDB Atlas | work | Auth is on Spark, Atlas is outside Google Cloud |

If Hosting files use more than Spark's 10 GB of storage, Hosting may stop too. Check **Firebase → Hosting → Usage**.

**Data.** Firebase says bucket data stays: "Any data will remain in your buckets, but it will be inaccessible until you upgrade to the Blaze pricing plan." The Cloud Billing docs add, with no time frame: "some of your Google Cloud resources might be removed and become non-recoverable. We recommend backing up any data." So keep the [backup](#backup-to-another-project) running, keep copies of the `MONGODB_URI` and `FIREBASE_SERVICE_ACCOUNT_KEY` secrets outside Google Cloud, and link billing again within days, not months.

The function runs in the same project, so it stops too. It has nothing left to do.

### Measured on a throwaway project

On 2026-12-12, a copy of this setup ran on a test project: a default and a linked bucket in `us-east1` with public read rules and a token file, a Hosting page, and a Cloud Run service and the function in `us-east4`. The storage alert used the threshold 5 MiB instead of 5 GiB. Times are UTC.

| Step | Time | Since the step before |
|---|---|---|
| Hourly Storage traffic passes the threshold | 17:35 | |
| Monitoring opens the incident | 17:37:17 | about 2 minutes, `duration: 60s` included |
| The function unlinks billing | 17:37:21 | 4 seconds |
| Storage answers 402 or 403 to most requests | 17:37 | within seconds |
| Last Storage download that still succeeded | 17:41 | about 4 minutes, a shrinking share; 3 of 80 requests at 17:39 |
| Cloud Run answers 503 | 17:39:35 | about 2 minutes |
| Hosting | | served 200 the whole time |

So traffic kept flowing for about 6 minutes after the hourly sum passed the threshold, and the threshold itself was already spent. Data, rules releases, and the backup copy were untouched, and the backup stayed readable while billing was off.

After billing was linked again at 17:53:16, Cloud Run served again within 2 minutes, with no redeploy. Storage answered 200 to a growing share of requests and to every request from 18:06, about 13 minutes later.

On 2026-12-14 the test ran again, and the alert policy was left as it was until the incident closed:

| Step | Time | Since the step before |
|---|---|---|
| One 10 MiB download takes the hourly sum past the threshold | 08:50:17 | |
| Monitoring opens the incident | 08:57:15 | about 7 minutes |
| The function unlinks billing | 08:57:18 | 3 seconds |
| Last Storage request that still succeeded | 09:02:34 | about 5 minutes, a shrinking share |
| Repeat notification; the function cannot run, so Pub/Sub keeps retrying it | 09:27:16 | 30 minutes after the incident opened |
| The incident closes on its own | 09:56:21 | 59 minutes after it opened |
| Subscription seek, then billing linked again | 09:59:50 | |
| Storage answers 200 to every request | 10:09:15 | about 9 minutes, a growing share before |
| Cloud Run answers 200 to every request | 10:29:17 | about 30 minutes, with no redeploy |

Until it recovered, Cloud Run's front end answered 503 "The service you requested is not available yet", although the service showed as ready.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `PROJECT_ID` | required | Project whose billing is disabled. Without it the start fails, so a test deploy never aims at `crag-to-all` by default |
| `DRY_RUN` | `false` | `true`: read and log only. Any value but `true` or `false` fails the start |

The budget's own amount is the limit. There is no separate threshold.

## Set up

Run once in [Cloud Shell](https://shell.cloud.google.com), which has `gcloud`, Node.js, and your permissions.

```sh
git clone <this repository> && cd crag-to-all/cost-guard
PROJECT_ID=crag-to-all
REGION=us-east4
gcloud config set project $PROJECT_ID
PROJECT_NUMBER=$(gcloud projects describe $PROJECT_ID --format='value(projectNumber)')
SA=cost-guard@$PROJECT_ID.iam.gserviceaccount.com

# 1. APIs, topic, and a service account that may unlink this project's billing
gcloud services enable cloudfunctions.googleapis.com run.googleapis.com cloudbuild.googleapis.com \
  eventarc.googleapis.com pubsub.googleapis.com artifactregistry.googleapis.com \
  cloudbilling.googleapis.com cloudresourcemanager.googleapis.com monitoring.googleapis.com
gcloud pubsub topics create cost-guard
gcloud iam service-accounts create cost-guard --display-name=cost-guard
# billing.projectManager holds only the link and unlink permissions. Reading
# billingInfo needs resourcemanager.projects.get, from roles/browser. Eventarc
# checks that the trigger's account may use the project (serviceUsageConsumer).
for role in roles/billing.projectManager roles/browser roles/serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding $PROJECT_ID --member=serviceAccount:$SA --role=$role --condition=None
done

# 2. Deploy in dry run. If nodejs24 is not offered, use nodejs22.
gcloud functions deploy cost-guard --gen2 --region=$REGION --runtime=nodejs24 \
  --source=. --entry-point=costGuard --trigger-topic=cost-guard --retry \
  --service-account=$SA --trigger-service-account=$SA \
  --max-instances=1 --memory=256Mi --set-env-vars=PROJECT_ID=$PROJECT_ID,DRY_RUN=true
gcloud functions add-invoker-policy-binding cost-guard --region=$REGION --member=serviceAccount:$SA
```

If a command offers to grant a role, accept.

### 3. Test the dry run

```sh
gcloud pubsub topics publish cost-guard \
  --message='{"version":"1.2","incident":{"state":"open","policy_name":"cost-guard storage egress"}}'
gcloud pubsub topics publish cost-guard --message='{"costAmount":11,"budgetAmount":10,"currencyCode":"USD"}'
gcloud pubsub topics publish cost-guard --message='{"costAmount":9,"budgetAmount":10,"currencyCode":"USD"}'
gcloud functions logs read cost-guard --region=$REGION --limit=20
```

The first two should log `Dry run: would disable billing for crag-to-all (billingAccounts/…). The service account holds resourcemanager.projects.deleteBillingAssignment.`, the third `Budget cost 9 USD is below 10 USD.`

The dry run also asks Cloud Resource Manager whether the service account may unlink billing, so a live run does not first fail in an emergency:

- `A live run would fail: the service account lacks …`: `roles/billing.projectManager` from step 1 is missing.
- A `403` on `GET …/billingInfo`: `roles/browser` from step 1 is missing.
- `Could not check …`: read the error. Usually the Cloud Resource Manager API from step 1 is not enabled yet.

A project lock or an organization policy can still block a live unlink. Only a live test on a throwaway project shows that.

### 4. Go live

Run the deploy command from step 2 again with `DRY_RUN=false`.

### 5. Connect the budget

In **Billing → Budgets & alerts**, edit the budget:

- Under **Scope**, include project `crag-to-all` and all services. Clear the **Credits** boxes, so credits do not hide spending.
- Under **Amount**, choose **Specified amount** and enter the monthly cost that should shut the project down, such as $10. Email thresholds below 100% still warn you first. With **Last month's spend**, cost-guard ignores the budget and logs a warning: that amount follows normal spending and would shut the project down every month.
- Under **Manage notifications**, choose **Connect a Pub/Sub topic to this budget** and pick `projects/crag-to-all/topics/cost-guard`.

Budget notifications arrive several times a day.

### 6. Create the traffic alerts

Set up the [backup](#backup-to-another-project) first and let its first run finish. The storage alert may count the transfer's reads of the buckets like any download, and the first run copies everything.

In **Monitoring → Metrics Explorer**:

1. Check that `storage.googleapis.com/network/sent_bytes_count` grows when you download `pack.zip`.
2. Check whether `firebasehosting.googleapis.com/network/sent_bytes_count` exists. If it does not, take `monitoring/hosting-egress.json` out of `POLICIES` below: the budget still covers Hosting.
3. Compare the thresholds with real traffic. Show each metric over the last 30 days, aligned to a sum per hour. For Storage, filter to buckets `crag-to-all` and `crag-to-all.firebasestorage.app` and sum them. The busiest hour, backup runs included, must stay far below `thresholdValue`: 5 GiB in [`storage-egress.json`](monitoring/storage-egress.json), 2 GiB in [`hosting-egress.json`](monitoring/hosting-egress.json). Leave room for a club day when many people save crags offline (about 50 MB each). If the busiest hour comes close, raise `thresholdValue` in the file before you create the policy.

```sh
# Drop monitoring/hosting-egress.json if its metric does not exist (check 2 above).
POLICIES="monitoring/storage-egress.json monitoring/hosting-egress.json"
PUBSUB_CHANNEL=$(gcloud beta monitoring channels create --display-name="cost-guard topic" --type=pubsub \
  --channel-labels=topic=projects/$PROJECT_ID/topics/cost-guard --format='value(name)')
EMAIL_CHANNEL=$(gcloud beta monitoring channels create --display-name="cost-guard email" --type=email \
  --channel-labels=email_address=<your email> --format='value(name)')
# Creating the Pub/Sub channel creates Monitoring's notification service agent.
gcloud pubsub topics add-iam-policy-binding cost-guard --role=roles/pubsub.publisher \
  --member=serviceAccount:service-$PROJECT_NUMBER@gcp-sa-monitoring-notification.iam.gserviceaccount.com
for policy in $POLICIES; do
  sed -e "s#PUBSUB_CHANNEL#$PUBSUB_CHANNEL#g" -e "s#EMAIL_CHANNEL#$EMAIL_CHANNEL#g" $policy > /tmp/policy.json
  gcloud alpha monitoring policies create --policy-from-file=/tmp/policy.json
done
```

Alert conditions can have a small monthly charge. Check Cloud Monitoring pricing. At this volume the function, Pub/Sub, and Cloud Build stay within their free tiers.

Do not test the live function on `crag-to-all`: a restore can take up to a day. Test on a throwaway project instead: set `PROJECT_ID` at the top of the setup to that project, then deploy with `DRY_RUN=false` and publish the first test message from step 3.

## Backup to another project

A daily Storage Transfer Service job copies both buckets to a private bucket in project `crag-to-all-backup`. cost-guard unlinks only `crag-to-all`, so the copy stays readable while billing is off. The `crag-to-all` bucket also holds the MongoDB backups under `backups/mongo/`.

Set this up before the traffic alerts ([step 6](#6-create-the-traffic-alerts)). The first run copies both buckets in full, and the storage alert may count those reads like any download. If the alerts already exist, check the size first with `gcloud storage du -s gs://<bucket>`. If both buckets together come close to the storage threshold (5 GiB), raise the threshold of the `cost-guard storage egress` policy in **Monitoring → Alerting** until the first run has finished.

```sh
BACKUP_PROJECT=crag-to-all-backup
BACKUP_BUCKET=crag-to-all-backup
BILLING_ACCOUNT=$(gcloud billing projects describe crag-to-all --format='value(billingAccountName)' | sed 's#billingAccounts/##')
LOCATION=$(gcloud storage buckets describe gs://crag-to-all --format='value(location)')

gcloud projects create $BACKUP_PROJECT
gcloud billing projects link $BACKUP_PROJECT --billing-account=$BILLING_ACCOUNT
gcloud services enable storagetransfer.googleapis.com cloudresourcemanager.googleapis.com --project=$BACKUP_PROJECT

# Private, versioned: an overwrite keeps the old version for 90 days.
gcloud storage buckets create gs://$BACKUP_BUCKET --project=$BACKUP_PROJECT --location=$LOCATION \
  --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets update gs://$BACKUP_BUCKET --versioning
cat > /tmp/lifecycle.json <<'EOF'
{"rule": [{"action": {"type": "Delete"}, "condition": {"isLive": false, "daysSinceNoncurrentTime": 90}}]}
EOF
gcloud storage buckets update gs://$BACKUP_BUCKET --lifecycle-file=/tmp/lifecycle.json

# The backup project's transfer agent reads the sources and writes the copy.
gcloud transfer authorize --add-missing --project=$BACKUP_PROJECT
STS=project-$(gcloud projects describe $BACKUP_PROJECT --format='value(projectNumber)')@storage-transfer-service.iam.gserviceaccount.com
for bucket in crag-to-all crag-to-all.firebasestorage.app; do
  for role in roles/storage.legacyBucketReader roles/storage.objectViewer; do
    gcloud storage buckets add-iam-policy-binding gs://$bucket --member=serviceAccount:$STS --role=$role
  done
done

# No --delete-from: a file deleted at the source stays in the copy.
for bucket in crag-to-all crag-to-all.firebasestorage.app; do
  gcloud transfer jobs create gs://$bucket gs://$BACKUP_BUCKET/$bucket/ --project=$BACKUP_PROJECT \
    --schedule-repeats-every=1d --overwrite-when=different --description="backup $bucket"
done
```

Check the first run with `gcloud transfer operations list --project=$BACKUP_PROJECT`, then compare sizes with `gcloud storage du -s gs://<bucket>` and `gcloud storage du -s gs://$BACKUP_BUCKET/<bucket>/`. Give the backup project its own budget, with email alerts only.

To restore a file: `gcloud storage cp gs://$BACKUP_BUCKET/<bucket>/<path> gs://<bucket>/<path>`.

## Restore

1. If an alert fired, wait until **Monitoring → Alerting** shows the incident closed. It closes once the hourly sum drops below the threshold. In the test, with billing off and the policy left as it was, it closed 59 minutes after it opened, about an hour after the traffic stopped. Do not disable the alert policy to hurry this. In an earlier run, the incident of a disabled policy kept notifying and closed only through `autoClose`, 24 hours after it opened.
2. If the budget fired, raise the budget amount above this month's cost in **Billing → Budgets & alerts**. This works while billing is off. Otherwise the next notification disables billing again.
3. Drop the messages still waiting for the function. While billing is off the function cannot run, and Pub/Sub keeps retrying what it could not deliver. That includes the incident's repeat notification, sent 30 minutes after it opened. If that notification is under an hour old when billing comes back, the function disables billing again. Do this step before step 4: a seek works while billing is off, but `gcloud functions describe` does not, so find the subscription through the topic:

   ```sh
   for SUBSCRIPTION in $(gcloud pubsub topics list-subscriptions cost-guard --format='value(.)'); do
     gcloud pubsub subscriptions seek $SUBSCRIPTION --time=$(date -u +%Y-%m-%dT%H:%M:%SZ)
   done
   ```

4. Link billing again. The function's log names the account it unlinked:

   ```sh
   gcloud billing projects link crag-to-all --billing-account=<account id>
   ```

5. Check that `https://firebasestorage.googleapis.com/v0/b/crag-to-all.firebasestorage.app/o/index.json?alt=media` returns 200 and that `crag-api`'s health check passes. In the tests, Storage answered every request after 9 to 13 minutes, with some requests failing before that. Cloud Run came back after 2 minutes in one run and 30 in the other, both times with no redeploy. Google says services can take up to 24 hours to start again and some need a manual restart. If `crag-api` is still down after an hour, run the deploy workflow on `pre-prod`.
6. Next month, set the budget amount back.

## Limits

- Budget data lags by hours. With the budget alone, an attack can pass the budget by a fair amount before the shutdown. The traffic alerts react in minutes.
- An alert does not cap cost at its threshold. The tests measured 2 and 7 minutes from passing the threshold to the shutdown, then about 5 more minutes in which a shrinking share of Storage requests still succeeded. At about $0.12 per GB, a download at 1 Gbit/s costs about $1 a minute, so about $5 to $10 on top of the threshold's 5 GiB.
- A shutdown takes down the whole project, `crag-api` included, and a restore is not instant.
- Not covered: Netlify, which bills separately.
- `cost-guard` cannot unlink a project whose billing account is locked to it (Cloud Billing project lock).

## Development

```sh
npm test
npm run build
```

- [`src/trigger.ts`](src/trigger.ts) turns a Pub/Sub message into a decision.
- [`src/guard.ts`](src/guard.ts) reads and unlinks the project's billing through the Cloud Billing API, and [`src/index.ts`](src/index.ts) is the function entry point.
