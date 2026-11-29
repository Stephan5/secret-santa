output "url" {
  value = "https://${var.domain_name}"
}

# (for CI's deploy step: where the site's files go, and what to invalidate)
output "site_bucket" {
  value = aws_s3_bucket.site.bucket
}

# (empty while the site's on Fly)
output "distribution_id" {
  value = one(aws_cloudfront_distribution.site[*].id)
}

output "api_function_name" {
  value = one(aws_lambda_function.api[*].function_name)
}

output "hosting" {
  value = var.hosting
}
