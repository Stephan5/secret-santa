data "aws_route53_zone" "main" {
  name = var.hosted_zone_name
}

resource "aws_acm_certificate" "site" {
  provider          = aws.us_east_1
  domain_name       = var.domain_name
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "certificate_validation" {
  for_each = {
    for option in aws_acm_certificate.site.domain_validation_options : option.domain_name => option
  }

  zone_id         = data.aws_route53_zone.main.zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "site" {
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.site.arn
  validation_record_fqdns = [for record in aws_route53_record.certificate_validation : record.fqdn]
}

# (The certificate is CloudFront's, but kept on Fly too: it's free, and it
# saves waiting for a new one on the way back.)

# santa.blakeslee.uk: CloudFront on AWS, or the Fly app.
resource "aws_route53_record" "site" {
  for_each = local.on_aws ? toset(["A", "AAAA"]) : toset([])

  zone_id = data.aws_route53_zone.main.zone_id
  name    = var.domain_name
  type    = each.value

  alias {
    name                   = aws_cloudfront_distribution.site[0].domain_name
    zone_id                = aws_cloudfront_distribution.site[0].hosted_zone_id
    evaluate_target_health = false
  }
}

locals {
  # The app's name, from fly.toml, so it's only written down there
  fly_app = regex("(?m)^app\\s*=\\s*\"([^\"]+)\"", file("${path.module}/../fly.toml"))[0]
}

# Fly issues its own certificate for it (fly certs add, in docs/fly.md),
# from Let's Encrypt, once this points at the app. A CNAME can't share a
# name with the A and AAAA records above, so switching between the two may
# take a second apply.
#
# (While the site's on Fly, CI doesn't apply this config, and docs/fly.md
# makes this record by hand, from infra/fly/dns.json. Applying with
# hosting = "fly" takes that one over.)
resource "aws_route53_record" "fly" {
  count = local.on_aws ? 0 : 1

  zone_id         = data.aws_route53_zone.main.zone_id
  name            = var.domain_name
  type            = "CNAME"
  ttl             = 300
  records         = ["${local.fly_app}.fly.dev"]
  allow_overwrite = true
}
