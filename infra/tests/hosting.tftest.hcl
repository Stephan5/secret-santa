# What each var.hosting makes, against mocked providers (so it needs no AWS
# account): on Fly, nothing of CloudFront or the Lambda, and the site's
# name pointing at the app; on AWS, the lot. terraform -chdir=infra test

mock_provider "aws" {
  # (plausible enough for the provider to plan with)
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{}"
    }
  }

  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }
}

mock_provider "aws" {
  alias = "us_east_1"

  # (known at plan, as the real one's is once requested)
  override_resource {
    target          = aws_acm_certificate.site
    override_during = plan
    values = {
      arn = "arn:aws:acm:us-east-1:123456789012:certificate/00000000-0000-0000-0000-000000000000"
      domain_validation_options = [{
        domain_name           = "santa.blakeslee.uk"
        resource_record_name  = "_x.santa.blakeslee.uk."
        resource_record_type  = "CNAME"
        resource_record_value = "_y.acm-validations.aws."
      }]
    }
  }
}

mock_provider "archive" {}

run "on_fly" {
  command = plan

  variables {
    hosting = "fly"
  }

  assert {
    condition = alltrue([
      length(aws_cloudfront_distribution.site) == 0,
      length(aws_cloudfront_origin_access_control.site) == 0,
      length(aws_cloudfront_function.spa_rewrite) == 0,
      length(aws_lambda_function.api) == 0,
      length(aws_lambda_function_url.api) == 0,
      length(aws_lambda_permission.cloudfront_function) == 0,
      length(aws_s3_bucket_policy.site) == 0,
    ])
    error_message = "Nothing of CloudFront or the Lambda is made on Fly."
  }

  assert {
    condition     = length(aws_route53_record.site) == 0 && aws_route53_record.fly[0].records == toset(["secret-santa-sorted.fly.dev"])
    error_message = "On Fly, the site's name is a CNAME to the app in fly.toml."
  }

  assert {
    condition     = aws_dynamodb_table.main.name == "secret-santa"
    error_message = "The table is kept."
  }
}

run "on_aws" {
  command = plan

  variables {
    hosting = "aws"
  }

  assert {
    condition = alltrue([
      length(aws_cloudfront_distribution.site) == 1,
      length(aws_lambda_function.api) == 1,
      length(aws_lambda_function_url.api) == 1,
      length(aws_s3_bucket_policy.site) == 1,
      length(aws_route53_record.site) == 2,
      length(aws_route53_record.fly) == 0,
    ])
    error_message = "On AWS, it's CloudFront and the Lambda, and the site's name aliases the distribution."
  }
}
