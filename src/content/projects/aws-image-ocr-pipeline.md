---
# Sources: legacy/AWS-projects.html (the old site; removed from the tree 2026-12-14, in git history at 7a6cb6f) and github.com/znahamama/aws-check-image-pipeline README; year from the
# resume (Dec 2025); role from the repo's contributors list (znahamama only, 9 of 9 commits).
title: AWS Serverless Image Ingestion & OCR Pipeline
slug: aws-image-ocr-pipeline
tagline: Event-driven AWS pipeline for secure image uploads, OCR extraction and metadata storage
tier: featured
order: 3
year: 2025
summary: >-
  A secure, serverless image ingestion pipeline on AWS. Clients upload images using short-lived presigned
  URLs, images are processed asynchronously, OCR text is extracted, and structured metadata is exposed
  through a REST API.
problem: >-
  Fraud-detection and financial platforms take in document and check images that must be uploaded securely,
  read with OCR and kept auditable. This project builds that ingestion step on AWS without a public bucket or
  long-lived client credentials.
role: >-
  Solo project. Built the upload and read API Lambda, the S3-triggered processor Lambda (SHA-256 hashing,
  Rekognition OCR, DynamoDB records) and the AWS setup around them.
highlights:
  - >-
    Clients upload straight to a private S3 bucket with short-lived presigned PUT URLs (5 minutes by
    default), bypassing API Gateway and Lambda.
  - >-
    An S3 ObjectCreated event triggers a processor Lambda that computes a SHA-256 hash, extracts text with
    Amazon Rekognition, and stores metadata and OCR results in DynamoDB.
  - >-
    A REST API on API Gateway and Lambda: POST /uploads, GET /images, and GET /images/{imageId} with OCR text,
    confidence and a time-limited download URL.
  - >-
    Private by default: public access fully blocked, least-privilege IAM roles, and no long-lived
    credentials exposed to clients.
# Panel text (round 4, approved 2026-12-14): condensed from the fields below; ** marks a number in the accent.
short:
  summary: "A secure, serverless AWS pipeline: upload images, extract their text, query it through a REST API."
  bullets:
    - "Uploads go straight to private S3 by presigned URL (**5**-minute default), skipping API Gateway."
    - "An S3 event triggers a Lambda: SHA-256 hash, Rekognition OCR, metadata in DynamoDB."
    - "Private by default: public access blocked, least-privilege IAM, no long-lived client credentials."
# Teaser (round 5, approved 2026-12-14): a stat line only for a real result; chips from the stack.
teaser:
  chips: [aws-lambda, amazon-s3, dynamodb, amazon-rekognition]
stack: [python, rest-apis, aws-lambda, api-gateway, amazon-s3, dynamodb, amazon-rekognition, iam, cloudwatch]
links:
  repo: https://github.com/znahamama/aws-check-image-pipeline
media: []
architecture:
  src: ../../assets/projects/aws-image-ocr-pipeline/architecture.png
  alt: >-
    Architecture. Upload flow: the client calls API Gateway POST /uploads, an image-api Lambda returns a
    presigned PUT URL, and the client uploads to a private S3 bucket. An ObjectCreated event triggers the
    image-processor Lambda, which hashes the image, runs Amazon Rekognition DetectText and writes metadata and
    OCR results to the DynamoDB ImageRecords table. Read flow: API Gateway GET /images and GET
    /images/{imageId} call the image-api Lambda, which reads DynamoDB and returns a presigned GET URL with a
    300-second TTL. Both Lambdas log to CloudWatch.
scene:
  color: purple
status: ready
---

## How it works

1. The client requests an upload URL from the API, which returns a presigned S3 PUT URL.
2. The client uploads the image directly to S3.
3. The S3 `ObjectCreated` event triggers the processor Lambda, which computes a SHA-256 hash, extracts OCR
   text with Amazon Rekognition, and stores metadata and OCR results in DynamoDB.
4. The client retrieves metadata or full OCR results through the API, which generates presigned S3 GET URLs
   for secure downloads.

## Design decisions

- **Asynchronous processing:** S3 events decouple ingestion from OCR, for scalability and fault isolation.
- **Metadata separate from objects:** DynamoDB keeps audit-friendly records independent of the object
  lifecycle.
- **Presigned URLs instead of public access:** no public bucket is needed.
- **Incremental enrichment:** the pipeline can add analysis later without breaking existing consumers.

## Next steps

Pagination for `/images`, MIME-type and file-size validation, and soft deletes.
