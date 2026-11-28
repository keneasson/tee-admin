/**
 * Creates the staging DynamoDB tables (#351) as structural clones of production:
 * same key schema, attribute definitions and GSIs/LSIs (read live from
 * `DescribeTable` of the prod tables), PAY_PER_REQUEST, plus TTL where prod has it.
 * Idempotent: tables that already exist are left alone.
 *
 * Production is only DESCRIBED here, never written.
 *
 *   eval "$(aws configure export-credentials --format env)"; export AWS_REGION=ca-central-1
 *   npx tsx scripts/create-staging-tables.ts
 */
import {
  DynamoDBClient,
  DescribeTableCommand,
  CreateTableCommand,
  DescribeTimeToLiveCommand,
  UpdateTimeToLiveCommand,
  waitUntilTableExists,
  type GlobalSecondaryIndex,
} from '@aws-sdk/client-dynamodb'

const PAIRS: Array<[source: string, target: string]> = [
  ['tee-admin', 'staging-tee-admin'],
  ['tee-schedules', 'staging-tee-schedules'],
  ['tee-sync-status', 'staging-tee-sync-status'],
]

const client = new DynamoDBClient({ region: process.env.AWS_REGION || 'ca-central-1' })

async function exists(name: string): Promise<boolean> {
  try {
    await client.send(new DescribeTableCommand({ TableName: name }))
    return true
  } catch (e: any) {
    if (e?.name === 'ResourceNotFoundException') return false
    throw e
  }
}

async function main() {
  for (const [source, target] of PAIRS) {
    if (!target.startsWith('staging-') || target === source) throw new Error('refusing: target must be a staging- table')
    const src = (await client.send(new DescribeTableCommand({ TableName: source }))).Table!
    const ttl = (await client.send(new DescribeTimeToLiveCommand({ TableName: source }))).TimeToLiveDescription

    if (await exists(target)) {
      console.log(`${target}: already exists`)
    } else {
      const gsis: GlobalSecondaryIndex[] | undefined = src.GlobalSecondaryIndexes?.map((g) => ({
        IndexName: g.IndexName,
        KeySchema: g.KeySchema,
        Projection: g.Projection,
      }))
      await client.send(
        new CreateTableCommand({
          TableName: target,
          BillingMode: 'PAY_PER_REQUEST',
          KeySchema: src.KeySchema,
          AttributeDefinitions: src.AttributeDefinitions,
          GlobalSecondaryIndexes: gsis && gsis.length ? gsis : undefined,
          LocalSecondaryIndexes: src.LocalSecondaryIndexes?.length
            ? src.LocalSecondaryIndexes.map((l) => ({ IndexName: l.IndexName, KeySchema: l.KeySchema, Projection: l.Projection }))
            : undefined,
        })
      )
      await waitUntilTableExists({ client, maxWaitTime: 300 }, { TableName: target })
      console.log(`${target}: created`)
    }

    if (ttl?.TimeToLiveStatus === 'ENABLED' && ttl.AttributeName) {
      const cur = (await client.send(new DescribeTimeToLiveCommand({ TableName: target }))).TimeToLiveDescription
      if (cur?.TimeToLiveStatus !== 'ENABLED' && cur?.TimeToLiveStatus !== 'ENABLING') {
        await client.send(
          new UpdateTimeToLiveCommand({
            TableName: target,
            TimeToLiveSpecification: { Enabled: true, AttributeName: ttl.AttributeName },
          })
        )
        console.log(`${target}: TTL enabled on ${ttl.AttributeName}`)
      }
    }
  }
}

main().catch((e) => {
  console.error(e?.message || e)
  process.exit(1)
})
