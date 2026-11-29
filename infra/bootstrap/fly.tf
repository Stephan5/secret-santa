# The Fly.io server's way into the table (docs/fly.md), while the site runs
# there: a user that can do only what the Lambda's role can (the boundary
# above, without the logs), on the one table. Its access key is made by
# hand and goes straight into Fly's secrets, so it's never in Terraform's
# state or the repository. Turn it off (var.fly_user = false) once the
# site's back on AWS.

resource "aws_iam_user" "fly" {
  count = var.fly_user ? 1 : 0

  name = "${var.name}-fly"
  # (deleting it deletes the access key made by hand, too)
  force_destroy = true
}

data "aws_iam_policy_document" "fly" {
  statement {
    sid = "Table"
    # What src/api/store/dynamo.ts does. (Transactions need no permission
    # of their own: each item in one is checked as its own Put, Update,
    # Delete or ConditionCheck.)
    actions = [
      "dynamodb:ConditionCheckItem",
      "dynamodb:DeleteItem",
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:Query",
      "dynamodb:UpdateItem",
    ]
    resources = ["arn:aws:dynamodb:${var.region}:${local.account_id}:table/${var.name}"]
  }
}

resource "aws_iam_user_policy" "fly" {
  count = var.fly_user ? 1 : 0

  name   = "table"
  user   = aws_iam_user.fly[0].name
  policy = data.aws_iam_policy_document.fly.json
}
